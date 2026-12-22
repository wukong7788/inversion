const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { credentialSafeEnvironment } = require("./settings-store");

const DEFAULT_COMMAND_TIMEOUT_MS = 5000;
const MIN_COMMAND_TIMEOUT_MS = 500;
const MAX_COMMAND_TIMEOUT_MS = 15000;
const DEFAULT_UPDATE_TIMEOUT_MS = 60_000;
const MAX_UPDATE_TIMEOUT_MS = 120_000;
const DEFAULT_LOGIN_TIMEOUT_MS = 180_000;
const MAX_LOGIN_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_BYTES = 256 * 1024;
const PROBE_SYMBOL = "US.AAPL";

/**
 * Builds a sanitized child environment with expanded PATH for macOS GUI launches.
 * @param {NodeJS.ProcessEnv} [baseEnv]
 * @param {string} [homeDir]
 * @returns {NodeJS.ProcessEnv}
 */
function buildMoomooExpandedEnv(baseEnv = process.env, homeDir = os.homedir()) {
  const env = credentialSafeEnvironment(baseEnv);
  const extraPaths = [
    path.join(homeDir, ".moomoo", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  const existing = String(env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean);
  const merged = [];
  const seen = new Set();
  for (const entry of [...extraPaths, ...existing]) {
    if (!seen.has(entry)) {
      seen.add(entry);
      merged.push(entry);
    }
  }
  env.PATH = merged.join(path.delimiter);
  return env;
}

/**
 * Redacts potential secrets from CLI error text before surfacing to UI/IPC.
 * @param {unknown} raw
 * @returns {string}
 */
function sanitizeErrorMessage(raw) {
  const text = String(raw || "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Unknown error";
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .replace(/\b([A-Za-z0-9_]*(?:token|secret|password|key)[A-Za-z0-9_]*\s*[:=]\s*)([^\s,;]+)/gi, "$1[REDACTED]")
    .slice(0, 240);
}

/**
 * Clamps command timeout into a safe bounded range.
 * @param {unknown} timeoutMs
 * @returns {number}
 */
function normalizeTimeoutMs(timeoutMs) {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) {
    return DEFAULT_COMMAND_TIMEOUT_MS;
  }
  return Math.min(MAX_COMMAND_TIMEOUT_MS, Math.max(MIN_COMMAND_TIMEOUT_MS, Math.floor(timeoutMs)));
}

/**
 * Default async execFile wrapper returning exit status, stdout, stderr, and error.
 * @param {string} file
 * @param {string[]} args
 * @param {Object} options
 * @param {Function} [execFileImpl]
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, code: number|string|null, killed: boolean, error: Error|null }>}
 */
function runCommand(file, args, options, execFileImpl = execFile) {
  return new Promise((resolve) => {
    execFileImpl(file, args, options, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        stdout: typeof stdout === "string" ? stdout : String(stdout || ""),
        stderr: typeof stderr === "string" ? stderr : String(stderr || ""),
        code: error && typeof error.code !== "undefined" ? error.code : 0,
        killed: Boolean(error && error.killed),
        error: error || null,
      });
    });
  });
}

/**
 * Resolves the `moomoo` CLI binary path via override, `which`, and standard install paths.
 * @param {Object} [deps]
 * @param {string|null} [deps.binaryPath]
 * @param {string} [deps.homeDir]
 * @param {NodeJS.ProcessEnv} [deps.env]
 * @param {string[]} [deps.candidatePaths]
 * @param {Function} [deps.existsSync]
 * @param {Function} [deps.execFile]
 * @param {number} [deps.timeoutMs]
 * @returns {Promise<string|null>}
 */
async function resolveMoomooBinary(deps = {}) {
  const existsSync = deps.existsSync || fs.existsSync;
  const homeDir = deps.homeDir || os.homedir();
  const env = deps.env || buildMoomooExpandedEnv(process.env, homeDir);
  const timeoutMs = normalizeTimeoutMs(deps.timeoutMs);
  const execFileImpl = deps.execFile || execFile;

  if (deps.binaryPath !== undefined) {
    if (typeof deps.binaryPath !== "string" || !deps.binaryPath.trim()) {
      return null;
    }
    const trimmed = deps.binaryPath.trim();
    return existsSync(trimmed) ? trimmed : null;
  }

  const whichCmd = process.platform === "win32" ? "where" : "which";
  const whichRes = await runCommand(
    whichCmd,
    ["moomoo"],
    {
      env,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024,
      windowsHide: true,
    },
    execFileImpl,
  );
  if (whichRes.ok) {
    const firstLine = whichRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (firstLine && existsSync(firstLine)) {
      return firstLine;
    }
  }

  const candidates = Array.isArray(deps.candidatePaths)
    ? deps.candidatePaths
    : [
        path.join(homeDir, ".moomoo", "bin", "moomoo"),
        "/opt/homebrew/bin/moomoo",
        "/usr/local/bin/moomoo",
      ];

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Parses semver string (without leading "v") from `moomoo version` output.
 * @param {string} [rawOutput]
 * @returns {string|null}
 */
function parseMoomooVersion(rawOutput) {
  const text = String(rawOutput || "").trim();
  if (!text) return null;
  const semverMatch = text.match(/\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/);
  if (semverMatch) {
    return semverMatch[1];
  }
  const firstLine = text.split(/\r?\n/)[0].trim();
  return firstLine ? firstLine.slice(0, 64) : null;
}

/**
 * Parses `moomoo auth status --format json` output without exposing token secrets.
 * @param {string} rawOutput
 * @param {number} [nowSec]
 * @returns {{
 *   parsed: boolean,
 *   loggedIn: boolean,
 *   expired: boolean,
 *   status: "logged_in"|"logged_out"|"expired"|"error",
 *   quoteEnabled: boolean,
 *   tradeEnabled: boolean,
 *   quotePermissions: string[],
 *   clientName: string|null,
 *   expiresAt: number|null,
 *   error: string|null
 * }}
 */
function parseMoomooAuthStatus(rawOutput, nowSec = Math.floor(Date.now() / 1000)) {
  let data;
  try {
    data = JSON.parse(String(rawOutput || ""));
  } catch {
    return {
      parsed: false,
      loggedIn: false,
      expired: false,
      status: "error",
      quoteEnabled: false,
      tradeEnabled: false,
      quotePermissions: [],
      clientName: null,
      expiresAt: null,
      error: "Failed to parse moomoo auth status JSON",
    };
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      parsed: false,
      loggedIn: false,
      expired: false,
      status: "error",
      quoteEnabled: false,
      tradeEnabled: false,
      quotePermissions: [],
      clientName: null,
      expiresAt: null,
      error: "Unexpected moomoo auth status payload",
    };
  }

  const permissions = data.permissions && typeof data.permissions === "object" ? data.permissions : {};
  const quoteEnabled = Boolean(permissions.quote);
  const tradeEnabled = Boolean(permissions.trade);
  const quotePermissions = Array.isArray(data.quote_permissions)
    ? data.quote_permissions
        .filter((item) => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];

  const token = data.token && typeof data.token === "object" ? data.token : null;
  const clientName =
    token && typeof token.client_name === "string" && token.client_name.trim()
      ? token.client_name.trim()
      : null;

  let expiresAt = null;
  if (token && typeof token.expires_at === "number" && Number.isFinite(token.expires_at) && token.expires_at > 0) {
    expiresAt = token.expires_at >= 1e12 ? Math.floor(token.expires_at / 1000) : Math.floor(token.expires_at);
  }

  const rawTokenStatus =
    token && typeof token.status === "string" ? token.status.trim().toLowerCase() : "";
  const isExpiredByTime = expiresAt !== null && expiresAt <= nowSec;

  if (rawTokenStatus.includes("expired") || (rawTokenStatus && isExpiredByTime && rawTokenStatus !== "not logged in" && rawTokenStatus !== "logged out")) {
    return {
      parsed: true,
      loggedIn: false,
      expired: true,
      status: "expired",
      quoteEnabled,
      tradeEnabled,
      quotePermissions,
      clientName,
      expiresAt,
      error: null,
    };
  }

  if (
    rawTokenStatus === "logged in" ||
    rawTokenStatus === "valid" ||
    rawTokenStatus === "authenticated" ||
    rawTokenStatus === "active"
  ) {
    return {
      parsed: true,
      loggedIn: true,
      expired: false,
      status: "logged_in",
      quoteEnabled,
      tradeEnabled,
      quotePermissions,
      clientName,
      expiresAt,
      error: null,
    };
  }

  return {
    parsed: true,
    loggedIn: false,
    expired: false,
    status: "logged_out",
    quoteEnabled,
    tradeEnabled,
    quotePermissions,
    clientName,
    expiresAt,
    error: null,
  };
}

/**
 * Parses semver transition hints such as "v0.5.0 -> v0.6.0" from CLI check/update output.
 * @param {string} rawOutput
 * @returns {{ latestVersion: string|null, updateAvailable: boolean }}
 */
function parseMoomooUpdateHint(rawOutput) {
  const match = String(rawOutput || "").match(
    /\bv?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\s*->\s*v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/i,
  );
  if (!match) {
    return { latestVersion: null, updateAvailable: false };
  }
  return {
    latestVersion: match[2],
    updateAvailable: match[1] !== match[2],
  };
}

/**
 * Parses `moomoo check` tabular output for token state, detail, API latency, and update hints.
 * @param {string} rawOutput
 * @returns {{
 *   tokenStatus: string|null,
 *   detail: string|null,
 *   apiReachable: boolean|null,
 *   apiLatencyMs: number|null,
 *   latestVersion: string|null,
 *   updateAvailable: boolean
 * }}
 */
function parseMoomooCheckOutput(rawOutput) {
  const lines = String(rawOutput || "").split(/\r?\n/);
  let tokenStatus = null;
  let detail = null;
  let apiReachable = null;
  let apiLatencyMs = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^key\s+value$/i.test(line) || /^-+\s+-+$/.test(line)) {
      continue;
    }

    const tokenMatch = line.match(/^Token\s+(.+)$/i);
    if (tokenMatch) {
      tokenStatus = tokenMatch[1].trim().toLowerCase();
      continue;
    }

    const detailMatch = line.match(/^Detail\s+(.+)$/i);
    if (detailMatch) {
      detail = detailMatch[1].trim();
      continue;
    }

    const apiMatch = line.match(/\bAPI\s+(ok|fail(?:ed)?|error|unreachable|timeout)\b(?:\s*\((\d+)\s*ms\))?/i);
    if (apiMatch) {
      const state = apiMatch[1].toLowerCase();
      apiReachable = state === "ok";
      if (apiMatch[2]) {
        const parsedMs = Number.parseInt(apiMatch[2], 10);
        if (Number.isFinite(parsedMs) && parsedMs >= 0) {
          apiLatencyMs = parsedMs;
        }
      }
    }
  }

  const updateHint = parseMoomooUpdateHint(rawOutput);
  return {
    tokenStatus,
    detail,
    apiReachable,
    apiLatencyMs,
    latestVersion: updateHint.latestVersion,
    updateAvailable: updateHint.updateAvailable,
  };
}

/**
 * Detects server-side auth invalidation (e.g. HTTP 401 [AUTH_INVALID]) from CLI output.
 * @param {string} combinedOutput
 * @returns {boolean}
 */
function looksAuthInvalidOutput(combinedOutput) {
  const text = String(combinedOutput || "");
  return (
    /\[AUTH_INVALID\]/i.test(text) ||
    /\bHTTP\s*401\b/i.test(text) ||
    /\b401\s+Unauthorized\b/i.test(text) ||
    /\b(?:token|session)\s+(?:is\s+)?(?:invalid|expired|revoked)\b/i.test(text) ||
    /Run\s+['"]?moomoo\s+auth\s+login['"]?/i.test(text) ||
    looksLoggedOutOutput(text)
  );
}

/**
 * Classifies non-JSON auth output to distinguish logged-out state from command errors.
 * @param {string} combinedOutput
 * @returns {boolean}
 */
function looksLoggedOutOutput(combinedOutput) {
  const lowered = String(combinedOutput || "").toLowerCase();
  return (
    lowered.includes("not logged in") ||
    lowered.includes("logged out") ||
    lowered.includes("login required") ||
    lowered.includes("no active token") ||
    lowered.includes("no token")
  );
}

/**
 * Inspects Moomoo CLI installation, authentication, permissions, and optional API connectivity.
 * Strictly read-only: only runs `version`, `auth status --format json`, and optionally `check`.
 *
 * @param {Object} [options]
 * @param {boolean} [options.checkConnectivity=false]
 * @param {number} [options.timeoutMs=5000]
 * @param {Object} [deps] Test-only dependency overrides (never exposed over IPC)
 * @returns {Promise<{
 *   installed: boolean,
 *   path: string|null,
 *   version: string|null,
 *   loggedIn: boolean,
 *   expired: boolean,
 *   status: "not_installed"|"logged_in"|"logged_out"|"expired"|"error",
 *   quoteEnabled: boolean,
 *   tradeEnabled: boolean,
 *   quotePermissions: string[],
 *   clientName: string|null,
 *   expiresAt: number|null,
 *   apiReachable: boolean|null,
 *   apiLatencyMs: number|null,
 *   error: string|null,
 *   checkedAt: string
 * }>}
 */
async function getMoomooCliStatus(options = {}, deps = {}) {
  const nowMs = typeof deps.now === "function" ? deps.now() : Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const checkedAt = new Date(nowMs).toISOString();
  const checkConnectivity = Boolean(options?.checkConnectivity);
  const timeoutMs = normalizeTimeoutMs(options?.timeoutMs);
  const homeDir = deps.homeDir || os.homedir();
  const env = deps.env || buildMoomooExpandedEnv(process.env, homeDir);
  const execFileImpl = deps.execFile || execFile;

  const binaryPath = await resolveMoomooBinary({
    ...deps,
    homeDir,
    env,
    timeoutMs,
    execFile: execFileImpl,
  });

  if (!binaryPath) {
    return {
      installed: false,
      path: null,
      version: null,
      loggedIn: false,
      expired: false,
      status: "not_installed",
      quoteEnabled: false,
      tradeEnabled: false,
      quotePermissions: [],
      clientName: null,
      expiresAt: null,
      apiReachable: null,
      apiLatencyMs: null,
      updateAvailable: false,
      latestVersion: null,
      error: null,
      checkedAt,
    };
  }

  const execOpts = {
    env,
    timeout: timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
    windowsHide: true,
  };

  const [versionRes, authRes, checkRes] = await Promise.all([
    runCommand(binaryPath, ["version"], execOpts, execFileImpl),
    runCommand(binaryPath, ["auth", "status", "--format", "json"], execOpts, execFileImpl),
    checkConnectivity
      ? runCommand(binaryPath, ["check"], execOpts, execFileImpl)
      : Promise.resolve(null),
  ]);

  const version = versionRes.ok
    ? parseMoomooVersion(versionRes.stdout || versionRes.stderr)
    : parseMoomooVersion(versionRes.stdout);

  let status = "error";
  let loggedIn = false;
  let expired = false;
  let quoteEnabled = false;
  let tradeEnabled = false;
  let quotePermissions = [];
  let clientName = null;
  let expiresAt = null;
  let error = null;

  const authJsonCandidate = authRes.stdout.trim();
  if (authJsonCandidate.startsWith("{")) {
    const parsedAuth = parseMoomooAuthStatus(authJsonCandidate, nowSec);
    status = parsedAuth.status;
    loggedIn = parsedAuth.loggedIn;
    expired = parsedAuth.expired;
    quoteEnabled = parsedAuth.quoteEnabled;
    tradeEnabled = parsedAuth.tradeEnabled;
    quotePermissions = parsedAuth.quotePermissions;
    clientName = parsedAuth.clientName;
    expiresAt = parsedAuth.expiresAt;
    error = parsedAuth.error;
  } else if (!authRes.ok) {
    const combined = `${authRes.stderr}\n${authRes.stdout}\n${authRes.error?.message || ""}`;
    if (looksLoggedOutOutput(combined)) {
      status = "logged_out";
      loggedIn = false;
      expired = false;
    } else {
      status = "error";
      error = authRes.killed
        ? `moomoo auth status timed out after ${timeoutMs}ms`
        : sanitizeErrorMessage(authRes.stderr || authRes.error?.message || "Failed to inspect moomoo auth status");
    }
  } else {
    status = "error";
    error = "Unexpected non-JSON output from moomoo auth status";
  }

  let apiReachable = null;
  let apiLatencyMs = null;
  let updateAvailable = false;
  let latestVersion = null;

  if (checkConnectivity && checkRes) {
    const checkCombined = `${checkRes.stdout}\n${checkRes.stderr}`;
    const parsedCheck = parseMoomooCheckOutput(checkCombined);
    apiReachable = parsedCheck.apiReachable;
    apiLatencyMs = parsedCheck.apiLatencyMs;
    updateAvailable = parsedCheck.updateAvailable;
    latestVersion = parsedCheck.latestVersion;

    if (parsedCheck.tokenStatus && parsedCheck.tokenStatus.includes("expired")) {
      expired = true;
      loggedIn = false;
      status = "expired";
    }

    if (!checkRes.ok && apiReachable === null) {
      apiReachable = false;
    }

    if (apiReachable === false && !error) {
      error = checkRes.killed
        ? `moomoo check timed out after ${timeoutMs}ms`
        : sanitizeErrorMessage(parsedCheck.detail || checkRes.stderr || checkRes.error?.message || "Moomoo API connectivity check failed");
    }
  }

  // Real read-only quote probe: `moomoo check` only checks local token timestamps & network;
  // a server-revoked token only surfaces as HTTP 401 [AUTH_INVALID] on an actual quote request.
  if (checkConnectivity && loggedIn && !expired) {
    const probeStartedAt = Date.now();
    const probeRes = await runCommand(
      binaryPath,
      ["snapshot", PROBE_SYMBOL, "--format", "json"],
      execOpts,
      execFileImpl,
    );
    const probeLatencyMs = Math.max(0, Date.now() - probeStartedAt);
    const probeStdoutTrimmed = probeRes.stdout.trim();
    const probeCombined = `${probeRes.stderr}\n${probeRes.stdout}\n${probeRes.error?.message || ""}`;
    const isJsonPayload =
      probeStdoutTrimmed.startsWith("{") || probeStdoutTrimmed.startsWith("[");

    if (probeRes.ok && isJsonPayload && !looksAuthInvalidOutput(probeCombined)) {
      apiReachable = true;
      error = null;
      if (apiLatencyMs === null) {
        apiLatencyMs = probeLatencyMs;
      }
    } else if (looksAuthInvalidOutput(probeCombined)) {
      expired = true;
      loggedIn = false;
      status = "expired";
      apiReachable = false;
      error =
        "Moomoo 服务端认证失效 (HTTP 401 [AUTH_INVALID])，请点击「重新登录」或在终端执行 moomoo auth login。";
    } else {
      apiReachable = false;
      if (!error) {
        error = probeRes.killed
          ? `moomoo snapshot probe timed out after ${timeoutMs}ms`
          : sanitizeErrorMessage(probeRes.stderr || probeRes.stdout || probeRes.error?.message || "Moomoo quote API probe failed");
      }
    }
  }

  return {
    installed: true,
    path: binaryPath,
    version,
    loggedIn,
    expired,
    status,
    quoteEnabled,
    tradeEnabled,
    quotePermissions,
    clientName,
    expiresAt,
    apiReachable,
    apiLatencyMs,
    updateAvailable,
    latestVersion,
    error,
    checkedAt,
  };
}

let moomooUpdateInFlight = null;

/**
 * Strips ANSI escapes and collapses whitespace for update messages.
 * @param {string} text
 * @returns {string}
 */
function cleanCliOutput(text) {
  return String(text || "")
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\r+/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" | ");
}

/**
 * Upgrades the local `moomoo` CLI binary via `moomoo update`.
 * Single-flight guarded; returns previous/current versions and a sanitized message.
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=60000]
 * @param {Object} [deps]
 * @returns {Promise<{
 *   ok: boolean,
 *   updated: boolean,
 *   upToDate: boolean,
 *   previousVersion: string|null,
 *   currentVersion: string|null,
 *   message: string
 * }>}
 */
async function updateMoomooCli(options = {}, deps = {}) {
  const executeUpdate = async () => {
    const rawTimeout = Number(options?.timeoutMs);
    const timeoutMs =
      Number.isFinite(rawTimeout) && rawTimeout >= 5000
        ? Math.min(MAX_UPDATE_TIMEOUT_MS, Math.floor(rawTimeout))
        : DEFAULT_UPDATE_TIMEOUT_MS;
    const homeDir = deps.homeDir || os.homedir();
    const env = deps.env || buildMoomooExpandedEnv(process.env, homeDir);
    const execFileImpl = deps.execFile || execFile;

    const binaryPath = await resolveMoomooBinary({
      ...deps,
      homeDir,
      env,
      timeoutMs: Math.min(timeoutMs, DEFAULT_COMMAND_TIMEOUT_MS),
      execFile: execFileImpl,
    });

    if (!binaryPath) {
      return {
        ok: false,
        updated: false,
        upToDate: false,
        previousVersion: null,
        currentVersion: null,
        message: "未检测到本机 Moomoo CLI，请先安装后再试。",
      };
    }

    const versionExecOpts = {
      env,
      timeout: DEFAULT_COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
    };
    const prevRes = await runCommand(binaryPath, ["version"], versionExecOpts, execFileImpl);
    const previousVersion = prevRes.ok
      ? parseMoomooVersion(prevRes.stdout || prevRes.stderr)
      : parseMoomooVersion(prevRes.stdout);

    const updateRes = await runCommand(
      binaryPath,
      ["update"],
      {
        env,
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
      },
      execFileImpl,
    );

    const nextRes = await runCommand(binaryPath, ["version"], versionExecOpts, execFileImpl);
    const currentVersion =
      (nextRes.ok
        ? parseMoomooVersion(nextRes.stdout || nextRes.stderr)
        : parseMoomooVersion(nextRes.stdout)) || previousVersion;

    const updated = Boolean(previousVersion && currentVersion && previousVersion !== currentVersion);
    const combined = cleanCliOutput(`${updateRes.stdout}\n${updateRes.stderr}`);
    const upToDate =
      updateRes.ok &&
      !updated &&
      (!combined || /already\s+(?:up[ -]to[ -]date|the\s+latest)|no\s+updates?/i.test(combined));

    if (!updateRes.ok) {
      const errMsg = updateRes.killed
        ? `moomoo update 超时 (${Math.round(timeoutMs / 1000)}s)`
        : sanitizeErrorMessage(combined || updateRes.error?.message || "Moomoo CLI 升级失败");
      return {
        ok: false,
        updated: false,
        upToDate: false,
        previousVersion,
        currentVersion,
        message: errMsg,
      };
    }

    const fallbackMsg = updated
      ? `Moomoo CLI 已从 v${previousVersion} 升级至 v${currentVersion}`
      : `Moomoo CLI 已是最新版本${currentVersion ? ` (v${currentVersion})` : ""}`;

    return {
      ok: true,
      updated,
      upToDate,
      previousVersion,
      currentVersion,
      message: combined ? sanitizeErrorMessage(combined) : fallbackMsg,
    };
  };

  const hasCustomDeps = Object.keys(deps).length > 0;
  if (hasCustomDeps) {
    return executeUpdate();
  }
  if (moomooUpdateInFlight) {
    return moomooUpdateInFlight;
  }
  moomooUpdateInFlight = executeUpdate().finally(() => {
    moomooUpdateInFlight = null;
  });
  return moomooUpdateInFlight;
}

let moomooLoginInFlight = null;

/**
 * Triggers interactive browser OAuth2 login via `moomoo auth login` on explicit user click.
 * Single-flight guarded; returns `{ ok, message }` with sanitized CLI output.
 * @param {Object} [options]
 * @param {number} [options.timeoutMs=180000]
 * @param {Object} [deps]
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
async function loginMoomooCli(options = {}, deps = {}) {
  const executeLogin = async () => {
    const rawTimeout = Number(options?.timeoutMs);
    const timeoutMs =
      Number.isFinite(rawTimeout) && rawTimeout >= 5000
        ? Math.min(MAX_LOGIN_TIMEOUT_MS, Math.floor(rawTimeout))
        : DEFAULT_LOGIN_TIMEOUT_MS;
    const homeDir = deps.homeDir || os.homedir();
    const env = deps.env || buildMoomooExpandedEnv(process.env, homeDir);
    const execFileImpl = deps.execFile || execFile;

    const binaryPath = await resolveMoomooBinary({
      ...deps,
      homeDir,
      env,
      timeoutMs: Math.min(timeoutMs, DEFAULT_COMMAND_TIMEOUT_MS),
      execFile: execFileImpl,
    });

    if (!binaryPath) {
      return {
        ok: false,
        message: "未检测到本机 Moomoo CLI，请先安装后再试。",
      };
    }

    const res = await runCommand(
      binaryPath,
      ["auth", "login", "--client-name", "Inversion Desktop"],
      {
        env,
        timeout: timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
      },
      execFileImpl,
    );

    const combined = cleanCliOutput(`${res.stdout}\n${res.stderr}`);
    if (!res.ok) {
      return {
        ok: false,
        message: res.killed
          ? `Moomoo 浏览器登录超时 (${Math.round(timeoutMs / 1000)}s)，请重试。`
          : sanitizeErrorMessage(combined || res.error?.message || "Moomoo CLI 登录失败"),
      };
    }

    return {
      ok: true,
      message: "Moomoo CLI 登录授权成功。",
    };
  };

  const hasCustomDeps = Object.keys(deps).length > 0;
  if (hasCustomDeps) {
    return executeLogin();
  }
  if (moomooLoginInFlight) {
    return moomooLoginInFlight;
  }
  moomooLoginInFlight = executeLogin().finally(() => {
    moomooLoginInFlight = null;
  });
  return moomooLoginInFlight;
}

module.exports = {
  DEFAULT_COMMAND_TIMEOUT_MS,
  buildMoomooExpandedEnv,
  getMoomooCliStatus,
  loginMoomooCli,
  looksAuthInvalidOutput,
  parseMoomooAuthStatus,
  parseMoomooCheckOutput,
  parseMoomooUpdateHint,
  parseMoomooVersion,
  resolveMoomooBinary,
  sanitizeErrorMessage,
  updateMoomooCli,
};
