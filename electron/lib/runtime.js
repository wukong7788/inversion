const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

function resolvePrimaryProjectRoot(projectRoot) {
  try {
    const commonDir = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd: projectRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
    return path.basename(commonDir) === ".git" ? path.dirname(commonDir) : projectRoot;
  } catch {
    return projectRoot;
  }
}

function createRuntime(app, projectRoot, options = {}) {
  const bundledDataDir = path.join(projectRoot, "data");
  const developmentProjectRoot = app.isPackaged
    ? projectRoot
    : resolvePrimaryProjectRoot(projectRoot);
  let statusCache = null;
  let settingsStore = options.settingsStore || null;

  function setSettingsStore(store) {
    settingsStore = store;
  }

  function defaultDataDir() {
    return app.isPackaged ? path.join(app.getPath("userData"), "data") : bundledDataDir;
  }

  function dataDir() {
    if (process.env.INVERSION_DATA_DIR) {
      return path.resolve(process.env.INVERSION_DATA_DIR);
    }
    const custom = settingsStore?.readDataSettings?.()?.customDataDir;
    if (custom && typeof custom === "string" && custom.trim()) {
      return path.resolve(custom.trim());
    }
    return defaultDataDir();
  }

  function isCustomDataDir() {
    return path.resolve(dataDir()) !== path.resolve(defaultDataDir());
  }

  function validateDataDir(targetPath) {
    if (!targetPath || typeof targetPath !== "string" || !targetPath.trim()) {
      return { valid: false, exists: false, writable: false, error: "Path cannot be empty." };
    }
    const resolved = path.resolve(targetPath.trim());
    try {
      if (fs.existsSync(resolved)) {
        const stat = fs.statSync(resolved);
        if (!stat.isDirectory()) {
          return {
            valid: false,
            exists: true,
            writable: false,
            error: "Specified path is not a directory.",
          };
        }
        const testFile = path.join(resolved, `.write_test_${process.pid}_${Date.now()}`);
        fs.writeFileSync(testFile, "ok");
        fs.rmSync(testFile, { force: true });
        return { valid: true, exists: true, writable: true, path: resolved };
      }
      let parent = path.dirname(resolved);
      while (!fs.existsSync(parent) && parent !== path.dirname(parent)) {
        parent = path.dirname(parent);
      }
      if (fs.existsSync(parent)) {
        const testFile = path.join(parent, `.write_test_${process.pid}_${Date.now()}`);
        fs.writeFileSync(testFile, "ok");
        fs.rmSync(testFile, { force: true });
        return { valid: true, exists: false, writable: true, path: resolved };
      }
      return {
        valid: false,
        exists: false,
        writable: false,
        error: "Parent directory is not writable.",
      };
    } catch (err) {
      return {
        valid: false,
        exists: fs.existsSync(resolved),
        writable: false,
        error: err.message,
      };
    }
  }

  function inspectDataDir(targetPath = dataDir()) {
    const resolved = path.resolve(targetPath);
    if (!fs.existsSync(resolved)) {
      return {
        exists: false,
        isEmpty: true,
        earnings: false,
        research: false,
        logs: false,
        starred: false,
      };
    }
    let entries = [];
    try {
      entries = fs.readdirSync(resolved);
    } catch {
      // ignore
    }
    return {
      exists: true,
      isEmpty: entries.length === 0,
      earnings: fs.existsSync(path.join(resolved, "earnings")),
      research:
        fs.existsSync(path.join(resolved, "research")) ||
        fs.existsSync(path.join(resolved, "thesis")),
      logs: fs.existsSync(path.join(resolved, "logs")),
      starred: fs.existsSync(path.join(resolved, "starred.json")),
    };
  }

  function initializeDataDirStructure(targetPath) {
    const resolved = path.resolve(targetPath);
    fs.mkdirSync(resolved, { recursive: true });
    fs.mkdirSync(path.join(resolved, "earnings", "reports"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "earnings", "transcripts"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "earnings", "summaries"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "earnings", "evidence"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "research", "theses"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "research", "logic_chains"), { recursive: true });
    fs.mkdirSync(path.join(resolved, "logs"), { recursive: true });
    return inspectDataDir(resolved);
  }

  function initialize() {
    const resolvedDataDir = dataDir();
    initializeDataDirStructure(resolvedDataDir);
    process.env.INVERSION_DATA_DIR = resolvedDataDir;
    process.env.INVERSION_PROJECT_ROOT = projectRoot;
    return {
      dataDir: resolvedDataDir,
      projectRoot,
    };
  }

  function bundledPythonPath() {
    return path.join(
      projectRoot,
      "python",
      ".venv",
      "bin",
      process.platform === "win32" ? "python.exe" : "python",
    );
  }

  function projectPythonPath() {
    const pythonName = process.platform === "win32" ? "python.exe" : "python";
    return process.platform === "win32"
      ? path.join(developmentProjectRoot, ".venv", "Scripts", pythonName)
      : path.join(developmentProjectRoot, ".venv", "bin", pythonName);
  }

  function sharedPythonPath() {
    const bundled = bundledPythonPath();
    if (fs.existsSync(bundled)) return bundled;
    const project = projectPythonPath();
    return fs.existsSync(project) ? project : null;
  }

  function findUv() {
    const candidates = [
      "uv",
      path.join(os.homedir(), ".local", "bin", "uv"),
      path.join(os.homedir(), ".cargo", "bin", "uv"),
    ];
    for (const candidate of candidates) {
      try {
        execFileSync(candidate, ["--version"], { stdio: "ignore", timeout: 5000 });
        if (candidate !== "uv") {
          const uvDir = path.dirname(candidate);
          const entries = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
          if (!entries.includes(uvDir)) {
            process.env.PATH = [uvDir, ...entries].join(path.delimiter);
          }
        }
        return candidate;
      } catch {
        // Try the next known location.
      }
    }
    return null;
  }

  function pythonStatus() {
    if (statusCache) return statusCache;
    const bundledPython = fs.existsSync(bundledPythonPath());
    const projectPython = !bundledPython && fs.existsSync(projectPythonPath());
    const uvPath = bundledPython || projectPython ? null : findUv();
    statusCache = {
      mode: bundledPython
        ? "bundled-python"
        : projectPython
          ? "project-python"
          : uvPath
            ? "uv"
            : "missing",
      bundledPython,
      bundledPythonPath: bundledPythonPath(),
      projectPython,
      projectPythonPath: projectPythonPath(),
      sharedPythonPath: sharedPythonPath(),
      uvAvailable: Boolean(uvPath),
      packaged: app.isPackaged,
      projectRoot,
      dataDir: dataDir(),
    };
    return statusCache;
  }

  return {
    bundledPythonPath,
    projectPythonPath,
    sharedPythonPath,
    dataDir,
    defaultDataDir,
    isCustomDataDir,
    validateDataDir,
    inspectDataDir,
    initializeDataDirStructure,
    setSettingsStore,
    initialize,
    pythonStatus,
  };
}

module.exports = { createRuntime, resolvePrimaryProjectRoot };
