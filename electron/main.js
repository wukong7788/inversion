const { app, BrowserWindow, dialog, ipcMain, Menu, net, safeStorage, screen, shell } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createAgentRuntime } = require("./lib/agent-runtime");
const { createBrokerMcpManager } = require("./lib/broker-mcp-manager");
const { createIbManager } = require("./lib/ib-manager");
const { createRuntime } = require("./lib/runtime");
const { createSchedulerManager } = require("./lib/scheduler-manager");
const { createScreenerManager } = require("./lib/screener-manager");
const { createServerManager } = require("./lib/server-manager");
const { createSettingsStore } = require("./lib/settings-store");
const { createWindowStateStore } = require("./lib/window-state");
const { getMoomooCliStatus, loginMoomooCli, updateMoomooCli } = require("./lib/moomoo-cli-status");

const PROJECT_ROOT = app.isPackaged ? process.resourcesPath : path.join(__dirname, "..");
const FRONTEND_DIR = path.join(PROJECT_ROOT, "frontend");
const runtime = createRuntime(app, PROJECT_ROOT);

let mainWindow = null;
let serverManager = null;
let ibManager = null;
let brokerMcpManager = null;
let agentRuntime = null;
let screenerManager = null;
let schedulerManager = null;
let windowStateStore = null;
let quitting = false;

function logFilePath() {
  return path.join(
    app.isReady() ? app.getPath("userData") : os.tmpdir(),
    "inversion-electron.log",
  );
}

const createdLogDirs = new Set();

function appendLog(line) {
  try {
    const filePath = logFilePath();
    const dir = path.dirname(filePath);
    if (!createdLogDirs.has(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      createdLogDirs.add(dir);
    }
    fs.appendFileSync(filePath, `[${new Date().toISOString()}] ${line}\n`);
  } catch (error) {
    console.error("[electron] Failed to append log:", error.message);
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function errorPage(title, error) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error && error.stack ? error.stack : message;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>Inversion - Startup Error</title><style>
    body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#0b1120;color:#e2e8f0;padding:40px}
    main{max-width:860px;margin:auto}h1{font-size:22px;color:#f87171}p{color:#94a3b8;line-height:1.6}
    code,pre{font-family:SFMono-Regular,Menlo,monospace}code{color:#22d3ee}pre{white-space:pre-wrap;background:#111827;border:1px solid #ffffff1a;border-radius:8px;padding:16px;color:#cbd5e1}
    </style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
    <p>Log file: <code>${escapeHtml(logFilePath())}</code></p><pre>${escapeHtml(stack)}</pre></main></body></html>`;
}

function loadError(window, title, error) {
  window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorPage(title, error))}`);
}

function isAppUrl(target) {
  try {
    return new URL(target).origin === new URL(serverManager.appUrl).origin;
  } catch {
    return false;
  }
}

function isExternalUrl(target) {
  try {
    return ["https:", "http:"].includes(new URL(target).protocol);
  } catch {
    return false;
  }
}

function installNavigationPolicy(window) {
  window.webContents.on("will-navigate", (event, target) => {
    if (isAppUrl(target)) return;
    event.preventDefault();
    if (isExternalUrl(target)) shell.openExternal(target).catch(() => {});
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url) && !isAppUrl(url)) shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
}

function installContentSecurityPolicy(window) {
  const appOrigin = new URL(serverManager.appUrl).origin;
  window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    let responseOrigin = null;
    try {
      responseOrigin = new URL(details.url).origin;
    } catch {
      // Leave malformed/non-URL responses untouched.
    }
    if (responseOrigin !== appOrigin) {
      callback({ responseHeaders: details.responseHeaders });
      return;
    }
    const policy = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self' ws: wss:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join("; ");
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [policy],
      },
    });
  });
}

function createWindow(url) {
  const state = windowStateStore.load();
  const fallbackUrl = isAppUrl(url) ? url : serverManager.appUrl;
  const restoredUrl =
    typeof state.lastUrl === "string" && isAppUrl(state.lastUrl) ? state.lastUrl : fallbackUrl;
  let retryTimer = null;
  mainWindow = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    title: "Inversion",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  installNavigationPolicy(mainWindow);
  installContentSecurityPolicy(mainWindow);
  windowStateStore.attach(mainWindow);
  const rememberUrl = (_event, target, isMainFrame) => {
    if (isMainFrame !== false && isAppUrl(target)) windowStateStore.setLastUrl(target);
  };
  mainWindow.webContents.on("did-navigate", rememberUrl);
  mainWindow.webContents.on("did-navigate-in-page", rememberUrl);
  const recoverPageLoad = (target) => {
    if (retryTimer || !mainWindow || mainWindow.isDestroyed() || !isAppUrl(target)) return;
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (!mainWindow || mainWindow.isDestroyed()) return;
      try {
        await serverManager.ensureReady();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        await mainWindow.loadURL(target);
      } catch (error) {
        appendLog(`[electron] Page recovery failed: ${error.message}`);
        recoverPageLoad(target);
      }
    }, 1000);
  };
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _description, target, isMainFrame) => {
    if (isMainFrame && errorCode === -102) recoverPageLoad(target);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    appendLog(
      `[electron] Renderer process gone: reason=${details.reason} exitCode=${details.exitCode}`,
    );
    if (details.reason !== "clean-exit" && mainWindow && !mainWindow.isDestroyed()) {
      loadError(
        mainWindow,
        "Renderer Process Crashed",
        new Error(`Renderer exited unexpectedly (${details.reason}, exitCode=${details.exitCode})`),
      );
    }
  });
  if (state.isMaximized) mainWindow.maximize();
  mainWindow.loadURL(restoredUrl);
  mainWindow.on("closed", () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    windowStateStore.flush();
    mainWindow = null;
  });
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(isMac ? [{ role: "appMenu" }] : []),
      {
        label: "File",
        submenu: [isMac ? { role: "close" } : { role: "quit" }],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "resetZoom" },
        ],
      },
    ]),
  );
}

function assertTrustedSender(event) {
  if (!isAppUrl(event.senderFrame?.url || event.sender.getURL())) {
    throw new Error("Blocked IPC call from an untrusted renderer.");
  }
}

function registerIpc(settingsStore) {
  ipcMain.handle("reload-page", (event) => {
    assertTrustedSender(event);
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.webContents.reload();
    return true;
  });
  ipcMain.handle("integration-settings:get", (event) => {
    assertTrustedSender(event);
    return settingsStore.publicIntegrationSettings();
  });
  ipcMain.handle("integration-settings:save", (event, payload) => {
    assertTrustedSender(event);
    return settingsStore.saveIntegrationSettings(payload);
  });
  ipcMain.handle("ib:getSettings", (event) => {
    assertTrustedSender(event);
    return settingsStore.readIbSettings();
  });
  ipcMain.handle("ib:saveSettings", (event, payload) => {
    assertTrustedSender(event);
    const prev = settingsStore.readIbSettings();
    const next = settingsStore.saveIbSettings(payload);
    if (
      prev.mcpEndpoint !== next.mcpEndpoint ||
      prev.accountAllowlist !== next.accountAllowlist
    ) {
      ibManager?.stopMcpBridge?.();
      agentRuntime?.clearBrokerMcpBridgeWorkspace?.("ibkr");
    }
    return next;
  });
  ipcMain.handle("ib:getStatus", (event) => {
    assertTrustedSender(event);
    return ibManager.run("status", settingsStore.readIbSettings());
  });
  ipcMain.handle("ib:getSnapshot", (event) => {
    assertTrustedSender(event);
    return ibManager.run("snapshot", settingsStore.readIbSettings());
  });
  ipcMain.handle("ib:getMcpAuthStatus", (event) => {
    assertTrustedSender(event);
    return ibManager.getMcpAuthStatus();
  });
  ipcMain.handle("ib:authorizeMcp", (event) => {
    assertTrustedSender(event);
    return ibManager.authorizeMcp(settingsStore.readIbSettings());
  });
  ipcMain.handle("ib:disconnectMcp", async (event) => {
    assertTrustedSender(event);
    const result = await ibManager.disconnectMcp();
    agentRuntime?.clearBrokerMcpBridgeWorkspace?.("ibkr");
    return result;
  });
  ipcMain.handle("ib:listMcpTools", (event, options = {}) => {
    assertTrustedSender(event);
    return ibManager.listMcpTools(settingsStore.readIbSettings(), {
      forceRefresh: Boolean(options?.forceRefresh),
      allowOrders: false,
    });
  });
  ipcMain.handle("ib:callMcpTool", (event, payload = {}) => {
    assertTrustedSender(event);
    return ibManager.callMcpTool(
      payload?.toolName,
      payload?.args || {},
      settingsStore.readIbSettings(),
      { allowOrders: false },
    );
  });
  ipcMain.handle("ib:getMoomooCliStatus", (event, options = {}) => {
    assertTrustedSender(event);
    return getMoomooCliStatus({
      checkConnectivity: Boolean(options?.checkConnectivity),
    });
  });
  ipcMain.handle("ib:updateMoomooCli", (event) => {
    assertTrustedSender(event);
    return updateMoomooCli();
  });
  ipcMain.handle("ib:loginMoomooCli", (event) => {
    assertTrustedSender(event);
    return loginMoomooCli();
  });
  ipcMain.handle("brokerMcp:list", (event) => {
    assertTrustedSender(event);
    return brokerMcpManager.listAllStatuses();
  });
  ipcMain.handle("brokerMcp:getSettings", (event, brokerId) => {
    assertTrustedSender(event);
    return brokerMcpManager.getSettings(brokerId);
  });
  ipcMain.handle("brokerMcp:saveSettings", (event, payload = {}) => {
    assertTrustedSender(event);
    const prev = brokerMcpManager.getSettings(payload?.brokerId);
    const next = brokerMcpManager.saveSettings(payload?.brokerId, payload?.settings || {});
    if (
      prev.mcpEndpoint !== next.mcpEndpoint ||
      prev.accountAllowlist !== next.accountAllowlist
    ) {
      agentRuntime?.clearBrokerMcpBridgeWorkspace?.(payload?.brokerId);
    }
    return next;
  });
  ipcMain.handle("brokerMcp:getAuthStatus", (event, brokerId) => {
    assertTrustedSender(event);
    return brokerMcpManager.getAuthStatus(brokerId);
  });
  ipcMain.handle("brokerMcp:authorize", (event, brokerId) => {
    assertTrustedSender(event);
    return brokerMcpManager.authorize(brokerId);
  });
  ipcMain.handle("brokerMcp:disconnect", async (event, brokerId) => {
    assertTrustedSender(event);
    const result = await brokerMcpManager.disconnect(brokerId);
    agentRuntime?.clearBrokerMcpBridgeWorkspace?.(brokerId);
    return result;
  });
  ipcMain.handle("brokerMcp:testConnection", (event, brokerId) => {
    assertTrustedSender(event);
    return brokerMcpManager.testConnection(brokerId);
  });
  ipcMain.handle("brokerMcp:listTools", (event, payload = {}) => {
    assertTrustedSender(event);
    return brokerMcpManager.listTools(payload?.brokerId, {
      forceRefresh: Boolean(payload?.forceRefresh),
      allowOrders: payload?.allowOrders !== false,
    });
  });
  ipcMain.handle("data-dir:get-info", (event) => {
    assertTrustedSender(event);
    const cur = runtime.dataDir();
    const def = runtime.defaultDataDir();
    const validation = runtime.validateDataDir(cur);
    const inspect = runtime.inspectDataDir(cur);
    return {
      currentDataDir: cur,
      defaultDataDir: def,
      isCustom: runtime.isCustomDataDir(),
      writable: validation.writable,
      exists: validation.exists,
      stats: inspect,
    };
  });
  ipcMain.handle("data-dir:select-folder", async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Select Research Data Directory",
      defaultPath: runtime.dataDir(),
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const chosenPath = result.filePaths[0];
    const validation = runtime.validateDataDir(chosenPath);
    const inspect = runtime.inspectDataDir(chosenPath);
    return {
      canceled: false,
      path: chosenPath,
      validation,
      stats: inspect,
    };
  });
  ipcMain.handle("data-dir:validate", (event, dirPath) => {
    assertTrustedSender(event);
    const validation = runtime.validateDataDir(dirPath);
    const stats = runtime.inspectDataDir(dirPath);
    return { validation, stats };
  });
  ipcMain.handle("data-dir:save", (event, payload = {}) => {
    assertTrustedSender(event);
    const requestedPath = String(payload.customDataDir || "").trim();
    if (!requestedPath) {
      throw new Error("Target directory path cannot be empty.");
    }
    const validation = runtime.validateDataDir(requestedPath);
    if (!validation.writable) {
      throw new Error(validation.error || "Selected directory is not writable.");
    }
    if (payload.initializeStructure) {
      runtime.initializeDataDirStructure(requestedPath);
    }
    settingsStore.saveDataSettings({ customDataDir: requestedPath });
    appendLog(`[electron] dataDir changed to ${requestedPath} (restart required)`);
    return {
      success: true,
      currentDataDir: requestedPath,
      isCustom: true,
      restartRequired: true,
    };
  });
  ipcMain.handle("data-dir:reset", (event) => {
    assertTrustedSender(event);
    settingsStore.clearDataSettings();
    const def = runtime.defaultDataDir();
    appendLog(`[electron] dataDir reset to default ${def} (restart required)`);
    return {
      success: true,
      currentDataDir: def,
      isCustom: false,
      restartRequired: true,
    };
  });
  ipcMain.handle("app:relaunch", (event) => {
    assertTrustedSender(event);
    appendLog("[electron] application relaunch requested by user");
    app.relaunch();
    app.exit(0);
    return true;
  });
  ipcMain.handle("screener:refresh", (event, payload = {}) => {
    assertTrustedSender(event);
    if (!screenerManager) {
      return { ok: false, error: "Screener manager is not initialized." };
    }
    return screenerManager.refresh({ symbols: payload?.symbols || null });
  });
  ipcMain.handle("scheduler:getSettings", (event) => {
    assertTrustedSender(event);
    return schedulerManager.getSettings();
  });
  ipcMain.handle("scheduler:saveSettings", (event, payload) => {
    assertTrustedSender(event);
    return schedulerManager.saveSettings(payload);
  });
  ipcMain.handle("scheduler:getStatus", (event) => {
    assertTrustedSender(event);
    return schedulerManager.getStatus();
  });
  ipcMain.handle("scheduler:runNow", (event, payload = {}) => {
    assertTrustedSender(event);
    return schedulerManager.runNow({
      dryRun: Boolean(payload?.dryRun),
      symbols: Array.isArray(payload?.symbols) ? payload.symbols : null,
      pipelines: Array.isArray(payload?.pipelines) ? payload.pipelines : null,
      scope: payload?.scope && typeof payload.scope === "object" ? payload.scope : null,
      smartSkip: payload?.smartSkip !== false,
      maxConcurrency: payload?.maxConcurrency ?? null,
      trigger: "manual",
    });
  });
  ipcMain.handle("scheduler:getLogs", (event, payload = {}) => {
    assertTrustedSender(event);
    const rawLimit = payload?.limit;
    const clampedLimit =
      typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(2000, Math.max(1, Math.floor(rawLimit)))
        : 500;
    return schedulerManager.getLogs({
      runId: typeof payload?.runId === "string" ? payload.runId : null,
      limit: clampedLimit,
    });
  });
  ipcMain.handle("scheduler:stopRun", (event) => {
    assertTrustedSender(event);
    return schedulerManager.stopRun();
  });
  agentRuntime = createAgentRuntime({
    app,
    ipcMain,
    settingsStore,
    ibManager,
    brokerMcpManager,
    runtime,
    appendLog,
    getWindow: () => mainWindow,
    assertTrustedSender,
    projectRoot: PROJECT_ROOT,
    dataDir: runtime.dataDir(),
    getDataDir: () => runtime.dataDir(),
  });
}

async function startApplication() {
  const settingsStore = createSettingsStore({ app, safeStorage, appendLog });
  runtime.setSettingsStore(settingsStore);
  const paths = runtime.initialize();
  appendLog(
    `[electron] startup packaged=${app.isPackaged} projectRoot=${PROJECT_ROOT} dataDir=${paths.dataDir}`,
  );
  windowStateStore = createWindowStateStore({ app, screen });
  serverManager = createServerManager({
    app,
    frontendDir: FRONTEND_DIR,
    projectRoot: PROJECT_ROOT,
    runtime,
    settingsStore,
    appendLog,
    onCrash: (error, recovered) => {
      if (recovered) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(serverManager.appUrl);
      } else if (mainWindow && !mainWindow.isDestroyed()) {
        loadError(mainWindow, "Server Crashed", error);
      }
    },
  });
  const mcpFetchImpl = (url, init) =>
    app.isReady() && typeof net?.fetch === "function"
      ? net.fetch(url, init)
      : globalThis.fetch(url, init);
  ibManager = createIbManager({
    projectRoot: PROJECT_ROOT,
    runtime,
    settingsStore,
    shell,
    fetchImpl: mcpFetchImpl,
    appendLog,
  });
  brokerMcpManager = createBrokerMcpManager({
    ibManager,
    settingsStore,
    shell,
    fetchImpl: mcpFetchImpl,
    appendLog,
  });
  screenerManager = createScreenerManager({
    runtime,
    settingsStore,
    projectRoot: PROJECT_ROOT,
    appendLog,
  });
  schedulerManager = createSchedulerManager({
    app,
    projectRoot: PROJECT_ROOT,
    runtime,
    settingsStore,
    screenerManager,
    appendLog,
    sendEvent: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("scheduler-event", payload);
      }
    },
  });
  registerIpc(settingsStore);
  buildMenu();
  await serverManager.ensureReady();
  schedulerManager.start();
  createWindow(serverManager.appUrl);
}

function cleanup() {
  if (quitting) return;
  quitting = true;
  if (windowStateStore) windowStateStore.flush();
  if (schedulerManager) {
    schedulerManager.cleanup();
    schedulerManager = null;
  }
  if (screenerManager) {
    screenerManager.cleanup();
    screenerManager = null;
  }
  if (agentRuntime) {
    agentRuntime.cleanup();
    agentRuntime = null;
  }
  if (brokerMcpManager) brokerMcpManager.cleanup();
  if (ibManager) ibManager.cleanup();
  if (serverManager) serverManager.stop();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(() =>
    startApplication().catch((error) => {
      appendLog(`[electron] Startup error: ${error.stack || error.message}`);
      windowStateStore ||= createWindowStateStore({ app, screen });
      if (!serverManager) {
        serverManager = { appUrl: "http://127.0.0.1", baseUrl: "http://127.0.0.1" };
      }
      buildMenu();
      createWindow(
        `data:text/html;charset=utf-8,${encodeURIComponent(errorPage("Startup Error", error))}`,
      );
    }),
  );
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", cleanup);
}
