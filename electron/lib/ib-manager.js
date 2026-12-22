const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { createIbMcpClient } = require("./ib-mcp-client");
const { credentialSafeEnvironment } = require("./settings-store");

function createIbManager({
  projectRoot,
  runtime,
  settingsStore = null,
  shell = null,
  fetchImpl = globalThis.fetch,
  appendLog = () => {},
}) {
  let activeProcess = null;
  const mcpClient = settingsStore
    ? createIbMcpClient({
        settingsStore,
        openExternal: (url) => (shell ? shell.openExternal(url) : Promise.resolve()),
        fetchImpl,
        appendLog,
      })
    : null;

  function resolvePython() {
    const shared = runtime?.sharedPythonPath?.();
    if (shared && fs.existsSync(shared)) return shared;
    const bundled = runtime?.bundledPythonPath?.();
    if (bundled && fs.existsSync(bundled)) return bundled;
    const pythonName = process.platform === "win32" ? "python.exe" : "python";
    return process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", pythonName)
      : path.join(projectRoot, ".venv", "bin", pythonName);
  }

  function run(command, settings = {}) {
    if (activeProcess) activeProcess.kill();

    if (settings.provider === "mcp") {
      if (mcpClient) {
        return mcpClient.run(command, settings);
      }
      const endpoint = settings.mcpEndpoint || "https://api.ibkr.com/v1/api/mcp-public";
      let host = "api.ibkr.com";
      let port = 443;
      try {
        const parsed = new URL(endpoint);
        host = parsed.hostname || host;
        port = parsed.port ? Number(parsed.port) : parsed.protocol === "http:" ? 80 : 443;
      } catch {
        // Keep safe defaults for malformed fallback strings.
      }
      return Promise.resolve({
        ok: false,
        provider: "mcp",
        authRequired: true,
        error: `MCP mode configured (${endpoint}), but OAuth client store is not initialized.`,
        connection: {
          env: settings.environment || "paper",
          host,
          port,
          clientId: 0,
          connected: false,
          timestamp: new Date().toISOString(),
        },
      });
    }

    return new Promise((resolve) => {
      const python = resolvePython();
      if (!fs.existsSync(python)) {
        resolve({
          ok: false,
          error: `Python runtime not found at ${python}.`,
        });
        return;
      }
      const args = [
        "data/ib_snapshot.py",
        command,
        "--env",
        settings.environment,
        "--host",
        settings.host,
        "--port",
        String(settings.port),
        "--client-id",
        String(settings.clientId),
        "--timeout",
        String(settings.timeoutSec),
        ...(settings.accountAllowlist
          ? ["--account-allowlist", settings.accountAllowlist]
          : []),
      ];
      appendLog(`[electron] IB snapshot: ${python} ${args.join(" ")}`);
      let child;
      try {
        const childEnv = {
          ...credentialSafeEnvironment(process.env),
          PYTHONUNBUFFERED: "1",
          PYTHONPATH: projectRoot,
          INVERSION_DATA_DIR: runtime.dataDir(),
          INVERSION_PROJECT_ROOT: projectRoot,
        };
        child = spawn(python, args, {
          cwd: projectRoot,
          stdio: ["ignore", "pipe", "pipe"],
          env: childEnv,
        });
      } catch (error) {
        resolve({
          ok: false,
          error: `Failed to start IB snapshot: ${error.message}`,
        });
        return;
      }
      activeProcess = child;
      let settled = false;
      let stdout = "";
      const timeoutMs = settings.timeoutSec * 1000 + 5000;

      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (activeProcess === child) activeProcess = null;
        resolve(value);
      };
      const timer = setTimeout(() => {
        child.kill();
        finish({ ok: false, error: `IB snapshot timed out after ${timeoutMs / 1000}s` });
      }, timeoutMs);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk) => {
        appendLog(`[ib-snapshot stderr] ${chunk.toString().trimEnd()}`);
      });
      child.once("close", (code) => {
        try {
          finish(JSON.parse(stdout.trim()));
        } catch {
          finish({
            ok: false,
            error: `IB snapshot exited with code ${code}. Check Electron logs for details.`,
          });
        }
      });
      child.once("error", (error) => {
        finish({ ok: false, error: `Failed to start IB snapshot: ${error.message}` });
      });
    });
  }

  async function getMcpAuthStatus() {
    if (!mcpClient) {
      return {
        connected: false,
        expired: false,
        endpoint: "https://api.ibkr.com/v1/api/mcp-public",
        scope: "mcp.read",
        authorizedAt: null,
        expiresAt: null,
        maskedAccountId: null,
        hasRefreshToken: false,
      };
    }
    return mcpClient.getAuthStatus();
  }

  function authorizeMcp(settings = {}) {
    if (!mcpClient) {
      return Promise.resolve({ ok: false, error: "IBKR MCP OAuth client is not initialized." });
    }
    return mcpClient.authorize(settings);
  }

  async function disconnectMcp() {
    if (!mcpClient) {
      return { ok: true, auth: await getMcpAuthStatus() };
    }
    return mcpClient.disconnect();
  }

  function listMcpTools(settings = {}, options = {}) {
    if (!mcpClient) {
      return Promise.resolve({
        ok: false,
        provider: "mcp",
        authRequired: true,
        error: "IBKR MCP client is not initialized.",
        tools: [],
        blockedTools: [],
      });
    }
    const allowOrders = Boolean(settings?.allowOrders || options?.allowOrders);
    if (allowOrders && typeof mcpClient.listBridgeTools === "function") {
      return mcpClient.listBridgeTools(settings, { ...options, allowOrders: true });
    }
    if (typeof mcpClient.listReadOnlyTools === "function") {
      return mcpClient.listReadOnlyTools(settings, options);
    }
    return Promise.resolve({
      ok: false,
      provider: "mcp",
      authRequired: true,
      error: "IBKR MCP client is not initialized.",
      tools: [],
      blockedTools: [],
    });
  }

  function callMcpTool(toolName, args = {}, settings = {}, options = {}) {
    if (!mcpClient) {
      return Promise.reject(new Error("IBKR MCP client is not initialized."));
    }
    const allowOrders = Boolean(settings?.allowOrders || options?.allowOrders);
    if (allowOrders && typeof mcpClient.callPermittedTool === "function") {
      return mcpClient.callPermittedTool(toolName, args, settings, { allowOrders: true });
    }
    if (typeof mcpClient.callReadOnlyTool === "function") {
      return mcpClient.callReadOnlyTool(toolName, args, settings);
    }
    return Promise.reject(new Error("IBKR MCP client is not initialized."));
  }

  function openMcpBridgeTurn(settingsProvider, options) {
    if (!mcpClient || typeof mcpClient.openMcpBridgeTurn !== "function") {
      return Promise.resolve(null);
    }
    return mcpClient.openMcpBridgeTurn(settingsProvider, options);
  }

  function stopMcpBridge() {
    if (!mcpClient || typeof mcpClient.stopMcpBridge !== "function") {
      return { stopped: true };
    }
    return mcpClient.stopMcpBridge();
  }

  function cleanup() {
    if (activeProcess) activeProcess.kill();
    activeProcess = null;
    if (mcpClient) mcpClient.cleanup();
  }

  return {
    authorizeMcp,
    callMcpTool,
    cleanup,
    disconnectMcp,
    openMcpBridgeTurn,
    getMcpAuthStatus,
    listMcpTools,
    run,
    stopMcpBridge,
  };
}

module.exports = { createIbManager };
