const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { credentialSafeEnvironment } = require("./settings-store");

function resolveOptionsPythonPath(runtime, projectRoot) {
  const shared = runtime?.sharedPythonPath?.();
  const bundled = runtime?.bundledPythonPath?.();
  const pythonName = process.platform === "win32" ? "python.exe" : "python";
  const venvPython =
    process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", pythonName)
      : path.join(projectRoot, ".venv", "bin", pythonName);
  return (
    (shared && fs.existsSync(shared) && shared) ||
    (bundled && fs.existsSync(bundled) && bundled) ||
    venvPython
  );
}

/**
 * Executes a bounded single-symbol `strategies.options_advisor` scan for agent reverification.
 */
function runOptionsReverification({
  symbol,
  offline = false,
  runtime = null,
  projectRoot,
  activeDataDir = null,
  appendLog = () => {},
}) {
  const cleanSymbol = String(symbol || "").trim().toUpperCase();
  if (!cleanSymbol || !/^[A-Z0-9.\-_]{1,10}$/.test(cleanSymbol)) {
    throw new Error("Invalid symbol for reverification");
  }

  const python = resolveOptionsPythonPath(runtime, projectRoot);
  if (!fs.existsSync(python)) {
    return Promise.resolve({
      success: false,
      error: `Python runtime not found at ${python}.`,
      elapsedMs: 0,
    });
  }

  const args = ["-m", "strategies.options_advisor", "scan", "--symbols", cleanSymbol, "--limit", "1"];
  if (offline) {
    args.push("--offline");
  }

  appendLog(`[agent] Re-verifying options: ${python} ${args.join(" ")}`);
  const startTime = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    let child;
    let timeoutId;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timeoutId) clearTimeout(timeoutId);
      resolve(result);
    };

    const childEnv = {
      ...credentialSafeEnvironment(process.env),
      PYTHONUNBUFFERED: "1",
      PYTHONPATH: projectRoot,
      INVERSION_PROJECT_ROOT: projectRoot,
    };
    if (activeDataDir) childEnv.INVERSION_DATA_DIR = activeDataDir;

    try {
      child = spawn(python, args, {
        cwd: projectRoot,
        env: childEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      finish({
        success: false,
        error: err.message,
        elapsedMs: Date.now() - startTime,
      });
      return;
    }

    timeoutId = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish({
        success: false,
        error: "Options advisor reverification timed out after 60s.",
        elapsedMs: Date.now() - startTime,
      });
    }, 60_000);

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("close", (code) => {
      const elapsedMs = Date.now() - startTime;
      if (code !== 0 && !stdout.trim()) {
        finish({
          success: false,
          error: stderr.trim() || `Exit code ${code}`,
          elapsedMs,
        });
        return;
      }

      try {
        const parsed = JSON.parse(stdout.trim());
        const target =
          parsed?.result?.symbols?.[0]?.result_obj ||
          parsed?.symbols?.[0]?.result_obj ||
          parsed?.result_obj ||
          parsed;

        finish({
          success: true,
          verifiedAt: new Date().toISOString(),
          raw: parsed,
          strategyData: target,
          elapsedMs,
        });
      } catch (e) {
        finish({
          success: false,
          error: `Failed to parse options advisor output: ${e.message}`,
          rawOutput: stdout,
          elapsedMs,
        });
      }
    });

    child.on("error", (err) => {
      finish({
        success: false,
        error: err.message,
        elapsedMs: Date.now() - startTime,
      });
    });
  });
}

module.exports = {
  runOptionsReverification,
};
