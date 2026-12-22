const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { credentialSafeEnvironment } = require("./settings-store");

function parsePort(value) {
  const port = Number(value ?? 3099);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid ELECTRON_PORT: ${value}`);
  }
  return port;
}

function validateDevServerUrl(value) {
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "::1"].includes(url.hostname)) {
    throw new Error("ELECTRON_DEV_SERVER_URL must use HTTP on a loopback host.");
  }
  return url.toString();
}

function getStartupError(stderr, port) {
  if (/\bEADDRINUSE\b/.test(stderr)) {
    return new Error(
      `Server port ${port} is already in use. Stop the existing process or set ELECTRON_PORT to another free port.`,
    );
  }
  return null;
}

function waitForHttp(url, child = null, attempts = 60) {
  return new Promise((resolve, reject) => {
    const poll = (remaining) => {
      if (child && child.exitCode !== null) {
        reject(new Error(`Server exited during startup with code ${child.exitCode}`));
        return;
      }
      if (remaining <= 0) {
        reject(new Error(`Server did not start in time: ${url}`));
        return;
      }
      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode >= 200 && response.statusCode < 400) {
          resolve();
        } else {
          setTimeout(() => poll(remaining - 1), 500);
        }
      });
      request.once("error", () => setTimeout(() => poll(remaining - 1), 500));
      request.setTimeout(3000, () => request.destroy());
    };
    poll(attempts);
  });
}

function createServerManager({ app, frontendDir, projectRoot, runtime, settingsStore = null, appendLog, onCrash }) {
  const port = parsePort(process.env.ELECTRON_PORT);
  const baseUrl = `http://127.0.0.1:${port}`;
  const devServerUrl = validateDevServerUrl(process.env.ELECTRON_DEV_SERVER_URL);
  const appUrl = devServerUrl || baseUrl;
  let child = null;
  let startPromise = null;
  let crashCount = 0;
  let stopping = false;
  let ready = false;
  let restartTimer = null;

  function terminateChild(processHandle) {
    if (!processHandle || processHandle.exitCode !== null) return;
    try {
      if (process.platform !== "win32") process.kill(-processHandle.pid);
      else processHandle.kill();
    } catch {
      try {
        processHandle.kill();
      } catch {
        // The child may have exited between checks and kill.
      }
    }
  }

  function serveCli() {
    const packageJsonPath = require.resolve("@react-router/serve/package.json", {
      paths: [frontendDir],
    });
    const pkg = require(packageJsonPath);
    const relativeBin = pkg.bin && (pkg.bin["react-router-serve"] || pkg.bin);
    if (!relativeBin) throw new Error("@react-router/serve has no executable entry.");
    return path.join(path.dirname(packageJsonPath), relativeBin);
  }

  function buildFrontend() {
    if (app.isPackaged) {
      return Promise.reject(new Error("Packaged frontend build is missing."));
    }
    return new Promise((resolve, reject) => {
      const build = spawn("bun", ["run", "build"], {
        cwd: frontendDir,
        stdio: "inherit",
      });
      build.once("error", reject);
      build.once("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`Frontend build failed with code ${code}`)),
      );
    });
  }

  async function startStaticServer() {
    const serverEntry = path.join(frontendDir, "build", "server", "index.js");
    if (!fs.existsSync(serverEntry)) await buildFrontend();

    let startupError = null;
    let startupStderr = "";
    const omdoEnv = (await settingsStore?.omdoCredentialEnvironment?.()) || {};
    const serverEnv = {
      ...credentialSafeEnvironment(process.env),
      ...omdoEnv,
      ELECTRON_RUN_AS_NODE: "1",
      HOST: "127.0.0.1",
      PORT: String(port),
      INVERSION_DATA_DIR: runtime.dataDir(),
      INVERSION_PROJECT_ROOT: projectRoot || path.dirname(frontendDir),
    };
    const spawned = spawn(process.execPath, [serveCli(), "build/server/index.js"], {
      cwd: frontendDir,
      stdio: ["ignore", "pipe", "pipe"],
      env: serverEnv,
      detached: process.platform !== "win32",
    });
    child = spawned;
    spawned.stdout.on("data", (chunk) =>
      appendLog(`[server stdout] ${chunk.toString().trimEnd()}`),
    );
    spawned.stderr.on("data", (chunk) => {
      const output = chunk.toString();
      startupStderr += output;
      startupError ||= getStartupError(startupStderr, port);
      appendLog(`[server stderr] ${output.trimEnd()}`);
    });
    spawned.once("error", (error) => {
      appendLog(`[electron] Server process error: ${error.message}`);
    });
    spawned.once("exit", (code) => {
      if (child === spawned) child = null;
      const crashedAfterReady = ready;
      ready = false;
      if (stopping || !crashedAfterReady) return;
      crashCount += 1;
      const error = new Error(`React Router server exited with code ${code}`);
      appendLog(`[electron] ${error.message}`);
      if (crashCount > 3) {
        onCrash(error, false);
        return;
      }
      const delay = Math.min(1000 * 2 ** (crashCount - 1), 10000);
      if (restartTimer) clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        restartTimer = null;
        if (stopping) return;
        ensureReady()
          .then(() => {
            if (stopping) return;
            crashCount = 0;
            onCrash(null, true);
          })
          .catch((restartError) => {
            if (!stopping) onCrash(restartError, false);
          });
      }, delay);
    });

    try {
      await waitForHttp(baseUrl, spawned);
      if (child !== spawned || spawned.exitCode !== null) {
        throw startupError || new Error("Server process was replaced during startup.");
      }
    } catch (error) {
      if (child === spawned) {
        terminateChild(spawned);
        child = null;
        ready = false;
      }
      throw startupError || error;
    }
    ready = true;
  }

  function ensureReady() {
    if (stopping) return Promise.reject(new Error("Server manager is stopping."));
    if (devServerUrl) return waitForHttp(devServerUrl);
    if (startPromise) return startPromise;
    if (ready && child && child.exitCode === null) return Promise.resolve();
    startPromise = startStaticServer().finally(() => {
      startPromise = null;
    });
    return startPromise;
  }

  function stop() {
    stopping = true;
    ready = false;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (!child) return;
    terminateChild(child);
    child = null;
  }

  return { appUrl, baseUrl, ensureReady, stop };
}

module.exports = {
  createServerManager,
  getStartupError,
  parsePort,
  validateDevServerUrl,
  waitForHttp,
};
