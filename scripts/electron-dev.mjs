import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.dirname(scriptDir);
const frontendDir = path.join(projectRoot, "frontend");
const electronDir = path.join(projectRoot, "electron");
const host = "127.0.0.1";
const frontendPort = process.env.FRONTEND_DEV_PORT || "5173";
const frontendUrl = `http://${host}:${frontendPort}`;

function resolvePrimaryWorktreeRoot() {
  try {
    const commonDir = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd: projectRoot, encoding: "utf8" },
    ).trim();
    return path.basename(commonDir) === ".git" ? path.dirname(commonDir) : projectRoot;
  } catch {
    return projectRoot;
  }
}

function resolveDevelopmentPaths() {
  const primaryRoot = resolvePrimaryWorktreeRoot();
  const primaryDataDir = path.join(primaryRoot, "data");
  const dataDir = path.resolve(
    process.env.INVERSION_DATA_DIR ||
      (fs.existsSync(primaryDataDir) ? primaryDataDir : path.join(projectRoot, "data")),
  );
  return { primaryRoot, dataDir };
}

const developmentPaths = resolveDevelopmentPaths();
const developmentEnv = {
  ...process.env,
  INVERSION_DATA_DIR: developmentPaths.dataDir,
  INVERSION_PROJECT_ROOT: projectRoot,
};

if (process.argv.includes("--print-runtime-paths")) {
  console.log(JSON.stringify(developmentPaths, null, 2));
  process.exit(0);
}

let frontendProcess = null;
let electronProcess = null;
let shuttingDown = false;

function signalChild(child, signal) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    if (signal === "SIGKILL" || signal === "SIGTERM") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Child already exited.
    }
  }
}

function waitForExit(child, timeoutMs = 1500) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signalChild(child, "SIGKILL");
      resolve();
    }, timeoutMs);
    timer.unref?.();
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function shutdown(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  signalChild(electronProcess, "SIGTERM");
  signalChild(frontendProcess, "SIGTERM");
  await Promise.all([waitForExit(electronProcess), waitForExit(frontendProcess)]);
  process.exit(exitCode);
}

async function waitForDevServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (shuttingDown || frontendProcess?.exitCode !== null) {
      throw new Error("Frontend dev server exited before becoming ready");
    }
    try {
      const response = await fetch(frontendUrl, { signal: AbortSignal.timeout(1500) });
      if (response.ok || response.status < 500) return;
    } catch {
      // Dev server is still starting.
    }
    await delay(250);
  }
  throw new Error(`Frontend dev server did not start at ${frontendUrl}`);
}

process.once("SIGINT", () => void shutdown(0));
process.once("SIGTERM", () => void shutdown(0));

try {
  frontendProcess = spawn("bun", ["run", "dev", "--port", frontendPort], {
    cwd: frontendDir,
    env: {
      ...developmentEnv,
      HOST: host,
      VITE_USE_POLLING: process.env.VITE_USE_POLLING ?? "1",
    },
    stdio: "inherit",
    detached: process.platform !== "win32",
  });

  frontendProcess.once("error", (err) => {
    if (!shuttingDown) {
      console.error(`[electron:dev] Frontend dev server error: ${err.message}`);
      void shutdown(1);
    }
  });

  frontendProcess.once("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[electron:dev] Frontend dev server exited with code ${code}`);
      void shutdown(code || 1);
    }
  });

  console.log(`[electron:dev] Data directory: ${developmentPaths.dataDir}`);
  console.log(`[electron:dev] Starting frontend HMR server at ${frontendUrl}`);
  await waitForDevServer();

  electronProcess = spawn("bun", ["run", "debug"], {
    cwd: electronDir,
    env: {
      ...developmentEnv,
      ELECTRON_DEV_SERVER_URL: frontendUrl,
    },
    stdio: "inherit",
    detached: process.platform !== "win32",
  });

  electronProcess.once("error", (err) => {
    if (!shuttingDown) {
      console.error(`[electron:dev] Electron process error: ${err.message}`);
      void shutdown(1);
    }
  });

  electronProcess.once("exit", (code) => void shutdown(code || 0));
} catch (error) {
  console.error(`[electron:dev] ${error.message}`);
  await shutdown(1);
}
