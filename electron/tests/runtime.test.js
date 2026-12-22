const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { getStartupError, parsePort, validateDevServerUrl } = require("../lib/server-manager");
const { createRuntime } = require("../lib/runtime");
const {
  createSettingsStore,
  credentialSafeEnvironment,
  DEFAULT_OMDO_BASE_URL,
} = require("../lib/settings-store");
const { createWindowStateStore } = require("../lib/window-state");

const fakeSafeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value) => Buffer.from(`encrypted:${value}`, "utf-8"),
  decryptStringAsync: async (value) => ({
    result: value.toString("utf-8").replace(/^encrypted:/, ""),
    shouldReEncrypt: false,
  }),
};

test("sandboxed preload does not require local CommonJS modules and manages agent-event listeners", () => {
  const preloadSource = fs.readFileSync(path.join(__dirname, "..", "preload.js"), "utf8");
  const ipcRenderer = new EventEmitter();
  ipcRenderer.invoke = async () => ({ success: true });
  let exposedApi = null;

  vm.runInNewContext(preloadSource, {
    require(specifier) {
      assert.equal(specifier, "electron");
      return {
        contextBridge: {
          exposeInMainWorld(name, value) {
            assert.equal(name, "electronAPI");
            exposedApi = value;
          },
        },
        ipcRenderer,
      };
    },
  });

  assert.ok(exposedApi);
  assert.equal(exposedApi.syncData, undefined);
  assert.equal(exposedApi.news, undefined);

  const received = [];
  const removeFirst = exposedApi.agent.onAgentEvent((data) => received.push(["first", data]));
  const removeSecond = exposedApi.agent.onAgentEvent((data) => received.push(["second", data]));
  assert.equal(ipcRenderer.listenerCount("agent-event"), 1);
  ipcRenderer.emit("agent-event", {}, { type: "run_status", runId: "r1", status: "done" });
  assert.deepEqual(received, [
    ["first", { type: "run_status", runId: "r1", status: "done" }],
    ["second", { type: "run_status", runId: "r1", status: "done" }],
  ]);
  removeFirst();
  removeSecond();
  assert.equal(ipcRenderer.listenerCount("agent-event"), 0);
});

test("credential-safe child environments remove managed omdo and AI secrets", () => {
  assert.deepEqual(
    credentialSafeEnvironment({
      PATH: "/usr/bin",
      OMDO_API_KEY: "ambient-omdo",
      OMDO_API_BASE_URL: "https://omdo.dev",
      OPENAI_API_KEY: "ambient-openai",
      DEEPSEEK_API_KEY: "ambient-deepseek",
    }),
    { PATH: "/usr/bin" },
  );
});

test("parsePort accepts valid ports and rejects unsafe values", () => {
  assert.equal(parsePort("3099"), 3099);
  assert.throws(() => parsePort("3099; touch /tmp/pwned"), /Invalid ELECTRON_PORT/);
  assert.throws(() => parsePort("70000"), /Invalid ELECTRON_PORT/);
});

test("development server URL is restricted to loopback HTTP", () => {
  assert.equal(validateDevServerUrl("http://127.0.0.1:5173"), "http://127.0.0.1:5173/");
  assert.throws(
    () => validateDevServerUrl("https://example.com"),
    /must use HTTP on a loopback host/,
  );
});

test("server startup reports port conflicts instead of masking them", () => {
  const error = getStartupError("Error: listen EADDRINUSE: address already in use", 3099);
  assert.equal(
    error?.message,
    "Server port 3099 is already in use. Stop the existing process or set ELECTRON_PORT to another free port.",
  );
});

test("settings store encrypts omdo and AI keys with 0600 permissions and returns masked previews", async (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "inversion-settings-"));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));

  const store = createSettingsStore({
    app: { getPath: () => userDataDir },
    safeStorage: fakeSafeStorage,
    appendLog: () => {},
  });

  const initial = await store.publicIntegrationSettings();
  assert.equal(initial.omdo.baseUrl, DEFAULT_OMDO_BASE_URL);
  assert.equal(initial.omdo.apiKeySet, false);

  const saved = await store.saveIntegrationSettings({
    omdo: { baseUrl: "https://omdo.example.com/", apiKey: "omdo-secret-token-1234" },
    ai: { provider: "openai", model: "gpt-4.1", apiKey: "sk-test-secret-9999" },
  });
  assert.equal(saved.omdo.baseUrl, "https://omdo.example.com");
  assert.equal(saved.omdo.apiKeySet, true);
  assert.equal(saved.omdo.apiKeyPreview, "omdo••••1234");
  assert.equal(saved.ai.provider, "openai");
  assert.equal(saved.ai.profiles.openai.apiKeySet, true);
  assert.equal(saved.ai.profiles.openai.apiKey, undefined);

  const env = await store.omdoCredentialEnvironment();
  assert.deepEqual(env, {
    OMDO_API_BASE_URL: "https://omdo.example.com",
    OMDO_API_KEY: "omdo-secret-token-1234",
  });

  const settingsFile = path.join(userDataDir, "integration-settings.json");
  const onDisk = fs.readFileSync(settingsFile, "utf8");
  assert.doesNotMatch(onDisk, /omdo-secret-token-1234/);
  assert.doesNotMatch(onDisk, /sk-test-secret-9999/);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600);
  }

  fs.writeFileSync(
    path.join(userDataDir, "ib-settings.json"),
    JSON.stringify({ provider: "mcp", allowOrders: true, unexpectedFlag: "x" }),
    "utf8",
  );
  const ibLoaded = store.readIbSettings();
  assert.equal(ibLoaded.provider, "mcp");
  assert.equal("allowOrders" in ibLoaded, false);
  assert.equal("unexpectedFlag" in ibLoaded, false);
});

test("runtime initializes lightweight Inversion workspace directories without config files", (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "inversion-runtime-"));
  const userDataDir = path.join(rootDir, "userData");
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));

  const prevDataDir = process.env.INVERSION_DATA_DIR;
  const prevRoot = process.env.INVERSION_PROJECT_ROOT;
  delete process.env.INVERSION_DATA_DIR;
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.INVERSION_DATA_DIR;
    else process.env.INVERSION_DATA_DIR = prevDataDir;
    if (prevRoot === undefined) delete process.env.INVERSION_PROJECT_ROOT;
    else process.env.INVERSION_PROJECT_ROOT = prevRoot;
  });

  const runtime = createRuntime(
    { isPackaged: true, getPath: () => userDataDir },
    rootDir,
  );
  const initialized = runtime.initialize();
  assert.equal(initialized.dataDir, path.join(userDataDir, "data"));
  const stats = runtime.inspectDataDir(initialized.dataDir);
  assert.deepEqual(stats, {
    exists: true,
    isEmpty: false,
    earnings: true,
    research: true,
    logs: true,
    starred: false,
  });
});

test("window state store persists bounds and resets offscreen coordinates", (t) => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "inversion-window-"));
  t.after(() => fs.rmSync(userDataDir, { recursive: true, force: true }));

  const screenMock = {
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
  };
  const store = createWindowStateStore({
    app: { getPath: () => userDataDir },
    screen: screenMock,
  });
  const defaults = store.load();
  assert.equal(defaults.width > 0, true);

  const listeners = new Map();
  let bounds = { x: 120, y: 80, width: 1100, height: 760 };
  const fakeWindow = {
    isDestroyed: () => false,
    isMaximized: () => false,
    getBounds: () => bounds,
    on: (ev, fn) => listeners.set(ev, fn),
  };
  store.attach(fakeWindow);
  store.setLastUrl("http://127.0.0.1:3099/graph");
  store.flush();

  const reloadedStore = createWindowStateStore({
    app: { getPath: () => userDataDir },
    screen: screenMock,
  });
  const reloaded = reloadedStore.load();
  assert.equal(reloaded.x, 120);
  assert.equal(reloaded.y, 80);
  assert.equal(reloaded.width, 1100);
  assert.equal(reloaded.lastUrl, "http://127.0.0.1:3099/graph");

  bounds = { x: 5000, y: 5000, width: 1000, height: 700 };
  listeners.get("move")();
  store.flush();

  const resetLoaded = createWindowStateStore({
    app: { getPath: () => userDataDir },
    screen: screenMock,
  }).load();
  assert.equal(resetLoaded.x, undefined);
  assert.equal(resetLoaded.width, 1400);
});
