const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { credentialSafeEnvironment } = require("./settings-store");

function resolveProjectPythonPath(runtime, projectRoot) {
  const shared = runtime?.sharedPythonPath?.();
  const bundled = runtime?.bundledPythonPath?.();
  const project = runtime?.projectPythonPath?.();
  const pythonName = process.platform === "win32" ? "python.exe" : "python";
  const venvPython =
    process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", pythonName)
      : path.join(projectRoot, ".venv", "bin", pythonName);
  return (
    (shared && fs.existsSync(shared) && shared) ||
    (bundled && fs.existsSync(bundled) && bundled) ||
    (project && fs.existsSync(project) && project) ||
    venvPython
  );
}

function createScreenerManager({
  runtime,
  settingsStore,
  projectRoot,
  appendLog = () => {},
  spawnImpl = spawn,
  timeoutMs = 120_000,
}) {
  let activeChild = null;
  let killTimer = null;
  let refreshPromise = null;

  function stop() {
    if (!activeChild) return false;
    try {
      activeChild.kill("SIGTERM");
      if (!killTimer) {
        const target = activeChild;
        killTimer = setTimeout(() => {
          killTimer = null;
          if (target.exitCode === null && target.signalCode === null) {
            try {
              target.kill("SIGKILL");
            } catch {
              // Ignore concurrent exit.
            }
          }
        }, 1500);
        killTimer.unref?.();
      }
      return true;
    } catch {
      return false;
    }
  }

  function cleanup() {
    stop();
  }

  function refresh({ symbols = null } = {}) {
    if (refreshPromise) {
      return Promise.resolve({
        ok: false,
        inFlight: true,
        error: "Screener refresh is already running.",
      });
    }

    const python = resolveProjectPythonPath(runtime, projectRoot);
    if (!fs.existsSync(python)) {
      return Promise.resolve({ ok: false, error: `Python runtime not found at ${python}.` });
    }

    const dataDir = runtime.dataDir();
    const cleanedSymbols = Array.isArray(symbols)
      ? symbols
          .map((s) => String(s || "").trim().toUpperCase())
          .filter((s) => /^[A-Z0-9.-]{1,12}$/.test(s))
      : [];
    const args = ["-m", "src.screener.snapshot", "--data-dir", dataDir];
    if (cleanedSymbols.length > 0) {
      args.push("--symbols", cleanedSymbols.join(","));
    }

    refreshPromise = (async () => {
      const omdoEnv = (await settingsStore?.omdoCredentialEnvironment?.()) || {};
      const childEnv = {
        ...credentialSafeEnvironment(process.env),
        ...omdoEnv,
        INVERSION_DATA_DIR: dataDir,
        INVERSION_PROJECT_ROOT: projectRoot,
        PYTHONIOENCODING: "utf-8",
      };

      return new Promise((resolve) => {
        let settled = false;
        let stdout = "";
        let stderr = "";
        let timer = null;

        const finish = (result, { keepKillTimer = false } = {}) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (!keepKillTimer && killTimer) {
            clearTimeout(killTimer);
            killTimer = null;
          }
          activeChild = null;
          refreshPromise = null;
          resolve(result);
        };

        appendLog(`[screener] Running: ${python} ${args.join(" ")}`);
        const child = spawnImpl(python, args, {
          cwd: projectRoot,
          env: childEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        activeChild = child;

        timer = setTimeout(() => {
          stop();
          finish(
            { ok: false, error: `Screener refresh timed out after ${timeoutMs / 1000}s.` },
            { keepKillTimer: true },
          );
        }, timeoutMs);
        timer.unref?.();

        child.stdout?.on("data", (chunk) => {
          stdout += chunk.toString("utf8");
        });
        child.stderr?.on("data", (chunk) => {
          stderr += chunk.toString("utf8");
        });
        child.on("error", (err) => {
          finish({ ok: false, error: err?.message || String(err) });
        });
        child.on("close", (code) => {
          if (killTimer) {
            clearTimeout(killTimer);
            killTimer = null;
          }
          if (code !== 0) {
            finish({
              ok: false,
              error: stderr.trim() || `Screener snapshot exited with code ${code}.`,
            });
            return;
          }
          const lines = stdout
            .trim()
            .split(/\r?\n/)
            .filter(Boolean);
          const lastLine = lines.at(-1) || "";
          try {
            const parsed = JSON.parse(lastLine);
            finish({
              ok: true,
              latestPriceDate: parsed.latest_price_date || null,
              generatedAt: parsed.generated_at || null,
              symbolCount: Number(parsed.symbol_count || 0),
              pricedCount: Number(parsed.priced_count ?? 0),
              requestedSymbolCount: Number(parsed.requested_symbol_count ?? 0),
              requestedPricedCount: Number(parsed.requested_priced_count ?? 0),
              requestedLatestPriceDate: parsed.requested_latest_price_date || null,
              barsPersistedCount: Number(parsed.bars_persisted_count ?? 0),
              requestedPriceStatuses:
                parsed.requested_price_statuses &&
                typeof parsed.requested_price_statuses === "object"
                  ? parsed.requested_price_statuses
                  : undefined,
              outputPath: parsed.output_path || null,
              priceError: parsed.price_error || null,
              omdoError: parsed.omdo_error || null,
            });
          } catch (err) {
            finish({
              ok: false,
              error: `Invalid screener snapshot output: ${err instanceof Error ? err.message : String(err)}`,
            });
          }
        });
      });
    })();

    return refreshPromise;
  }

  return {
    refresh,
    stop,
    cleanup,
    isRunning: () => Boolean(refreshPromise),
  };
}

module.exports = { createScreenerManager, resolveProjectPythonPath };
