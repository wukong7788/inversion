const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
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
} = require("../lib/moomoo-cli-status");

test("buildMoomooExpandedEnv prepends ~/.moomoo/bin and homebrew paths without duplicates", () => {
  const env = buildMoomooExpandedEnv(
    {
      PATH: "/opt/homebrew/bin:/usr/bin:/bin",
      DEEPSEEK_API_KEY: "sk-secret-should-be-stripped",
    },
    "/Users/tester",
  );
  const parts = env.PATH.split(path.delimiter);
  assert.equal(parts[0], path.join("/Users/tester", ".moomoo", "bin"));
  assert.ok(parts.includes("/opt/homebrew/bin"));
  assert.ok(parts.includes("/usr/local/bin"));
  assert.equal(parts.filter((p) => p === "/opt/homebrew/bin").length, 1);
  assert.equal(env.DEEPSEEK_API_KEY, undefined);
});

test("parseMoomooVersion extracts semver from CLI output", () => {
  assert.equal(parseMoomooVersion("moomoo version v0.5.0 (darwin/arm64)\n"), "0.5.0");
  assert.equal(parseMoomooVersion("1.2.3-rc.1"), "1.2.3-rc.1");
  assert.equal(parseMoomooVersion("   "), null);
});

test("parseMoomooAuthStatus parses logged-in JSON and ignores raw secret fields", () => {
  const raw = JSON.stringify({
    permissions: { quote: true, trade: false },
    quote_permissions: ["quote:read", "quote:write"],
    token: {
      client_name: "tester@mac (moomoo CLI)",
      expires_at: 1794667899,
      logged_in_at: 1794660699,
      status: "logged in",
      access_token: "super-secret-raw-token",
      refresh_token: "super-secret-refresh",
    },
  });

  const parsed = parseMoomooAuthStatus(raw, 1794661000);
  assert.equal(parsed.status, "logged_in");
  assert.equal(parsed.loggedIn, true);
  assert.equal(parsed.expired, false);
  assert.equal(parsed.quoteEnabled, true);
  assert.equal(parsed.tradeEnabled, false);
  assert.deepEqual(parsed.quotePermissions, ["quote:read", "quote:write"]);
  assert.equal(parsed.clientName, "tester@mac (moomoo CLI)");
  assert.equal(parsed.expiresAt, 1794667899);
  assert.equal(parsed.error, null);
  assert.equal("access_token" in parsed, false);
  assert.equal("refresh_token" in parsed, false);
  assert.equal(JSON.stringify(parsed).includes("super-secret"), false);
});

test("parseMoomooAuthStatus detects expired token by status or timestamp", () => {
  const byTimestamp = parseMoomooAuthStatus(
    JSON.stringify({
      permissions: { quote: true, trade: false },
      quote_permissions: ["quote:read"],
      token: {
        client_name: "tester@mac",
        expires_at: 1700000000,
        status: "logged in",
      },
    }),
    1700000001,
  );
  assert.equal(byTimestamp.status, "expired");
  assert.equal(byTimestamp.loggedIn, false);
  assert.equal(byTimestamp.expired, true);

  const byStatus = parseMoomooAuthStatus(
    JSON.stringify({
      token: { status: "expired", expires_at: 1900000000 },
    }),
    1700000000,
  );
  assert.equal(byStatus.status, "expired");
  assert.equal(byStatus.loggedIn, false);
  assert.equal(byStatus.expired, true);
});

test("parseMoomooCheckOutput parses Token, Detail, and API latency", () => {
  const output = [
    "Key     Value",
    "------  -----------------------------------------",
    "Token   valid",
    "Detail  local quote or trade permission available",
    "CN API  ok (715 ms) https://webapi.moomoo.com",
  ].join("\n");

  const parsed = parseMoomooCheckOutput(output);
  assert.equal(parsed.tokenStatus, "valid");
  assert.equal(parsed.detail, "local quote or trade permission available");
  assert.equal(parsed.apiReachable, true);
  assert.equal(parsed.apiLatencyMs, 715);

  const failed = parseMoomooCheckOutput("Token   valid\nDetail  network error\nCN API  failed https://webapi.moomoo.com\n");
  assert.equal(failed.apiReachable, false);
  assert.equal(failed.apiLatencyMs, null);
  assert.equal(failed.detail, "network error");
});

test("resolveMoomooBinary uses which and falls back to candidate paths", async () => {
  const viaWhich = await resolveMoomooBinary({
    execFile: (cmd, args, _opts, cb) => {
      assert.equal(cmd, process.platform === "win32" ? "where" : "which");
      assert.deepEqual(args, ["moomoo"]);
      cb(null, "/custom/bin/moomoo\n", "");
    },
    existsSync: (p) => p === "/custom/bin/moomoo",
  });
  assert.equal(viaWhich, "/custom/bin/moomoo");

  const viaFallback = await resolveMoomooBinary({
    homeDir: "/Users/tester",
    execFile: (_cmd, _args, _opts, cb) => {
      cb(new Error("not found"), "", "");
    },
    existsSync: (p) => p === path.join("/Users/tester", ".moomoo", "bin", "moomoo"),
  });
  assert.equal(viaFallback, path.join("/Users/tester", ".moomoo", "bin", "moomoo"));

  const missing = await resolveMoomooBinary({
    homeDir: "/Users/tester",
    execFile: (_cmd, _args, _opts, cb) => {
      cb(new Error("not found"), "", "");
    },
    existsSync: () => false,
  });
  assert.equal(missing, null);
});

test("getMoomooCliStatus returns not_installed when binary is missing", async () => {
  const status = await getMoomooCliStatus(
    { checkConnectivity: true },
    {
      binaryPath: null,
      now: () => Date.UTC(2026, 10, 14, 13, 10, 0),
    },
  );

  assert.deepEqual(status, {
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
    checkedAt: "2026-11-14T13:10:00.000Z",
  });
});

test("getMoomooCliStatus runs only read-only version and auth status by default", async () => {
  const invocations = [];
  const status = await getMoomooCliStatus(
    {},
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: (p) => p === "/Users/tester/.moomoo/bin/moomoo",
      now: () => 1794661000 * 1000,
      execFile: (cmd, args, opts, cb) => {
        invocations.push({ cmd, args, timeout: opts.timeout });
        if (args[0] === "version") {
          cb(null, "moomoo version v0.5.0 (darwin/arm64)\n", "");
          return;
        }
        if (args[0] === "auth" && args[1] === "status") {
          cb(
            null,
            JSON.stringify({
              permissions: { quote: true, trade: false },
              quote_permissions: ["quote:read", "quote:write"],
              token: {
                client_name: "tester@mac (moomoo CLI)",
                expires_at: 1794667899,
                status: "logged in",
              },
            }),
            "",
          );
          return;
        }
        cb(new Error(`Unexpected command: ${args.join(" ")}`), "", "");
      },
    },
  );

  assert.equal(invocations.length, 2);
  assert.deepEqual(
    invocations.map((entry) => entry.args),
    [["version"], ["auth", "status", "--format", "json"]],
  );
  assert.ok(invocations.every((entry) => entry.timeout === DEFAULT_COMMAND_TIMEOUT_MS));
  assert.deepEqual(status, {
    installed: true,
    path: "/Users/tester/.moomoo/bin/moomoo",
    version: "0.5.0",
    loggedIn: true,
    expired: false,
    status: "logged_in",
    quoteEnabled: true,
    tradeEnabled: false,
    quotePermissions: ["quote:read", "quote:write"],
    clientName: "tester@mac (moomoo CLI)",
    expiresAt: 1794667899,
    apiReachable: null,
    apiLatencyMs: null,
    updateAvailable: false,
    latestVersion: null,
    error: null,
    checkedAt: new Date(1794661000 * 1000).toISOString(),
  });
});

test("getMoomooCliStatus runs moomoo check and snapshot probe when checkConnectivity is true", async () => {
  const invocations = [];
  const status = await getMoomooCliStatus(
    { checkConnectivity: true },
    {
      binaryPath: "/opt/homebrew/bin/moomoo",
      existsSync: (p) => p === "/opt/homebrew/bin/moomoo",
      now: () => 1794661000 * 1000,
      execFile: (_cmd, args, _opts, cb) => {
        invocations.push(args);
        if (args[0] === "version") {
          cb(null, "moomoo version v0.5.0 (darwin/arm64)", "");
          return;
        }
        if (args[0] === "auth") {
          cb(
            null,
            JSON.stringify({
              permissions: { quote: true, trade: false },
              quote_permissions: ["quote:read"],
              token: {
                client_name: "tester@mac",
                expires_at: 1794667899,
                status: "logged in",
              },
            }),
            "",
          );
          return;
        }
        if (args[0] === "check") {
          cb(
            null,
            "Key     Value\n------  -----------------------------------------\nToken   valid\nDetail  local quote or trade permission available\nCN API  ok (715 ms) https://webapi.moomoo.com\nNew version is available: v0.5.0 -> v0.6.0. Run `moomoo update` to update.\n",
            "",
          );
          return;
        }
        if (args[0] === "snapshot") {
          cb(null, JSON.stringify([{ code: "US.AAPL", last_price: 225.0 }]), "");
          return;
        }
        cb(new Error("Unexpected"), "", "");
      },
    },
  );

  assert.deepEqual(invocations, [
    ["version"],
    ["auth", "status", "--format", "json"],
    ["check"],
    ["snapshot", "US.AAPL", "--format", "json"],
  ]);
  assert.equal(status.apiReachable, true);
  assert.equal(status.apiLatencyMs, 715);
  assert.equal(status.updateAvailable, true);
  assert.equal(status.latestVersion, "0.6.0");
  assert.equal(status.error, null);

  // If `moomoo check` transiently reported failure but real quote snapshot succeeds, stale error clears.
  const recovered = await getMoomooCliStatus(
    { checkConnectivity: true },
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      now: () => 1794661000 * 1000,
      execFile: (_cmd, args, _opts, cb) => {
        if (args[0] === "version") {
          cb(null, "moomoo version v0.6.0", "");
          return;
        }
        if (args[0] === "auth") {
          cb(
            null,
            JSON.stringify({
              permissions: { quote: true, trade: false },
              quote_permissions: ["quote:read"],
              token: { expires_at: 1794667899, status: "logged in" },
            }),
            "",
          );
          return;
        }
        if (args[0] === "check") {
          const err = Object.assign(new Error("Command failed"), { code: 1 });
          cb(err, "", "transient check error");
          return;
        }
        if (args[0] === "snapshot") {
          cb(null, JSON.stringify([{ code: "US.AAPL", last_price: 225.0 }]), "");
          return;
        }
        cb(new Error("Unexpected"), "", "");
      },
    },
  );
  assert.equal(recovered.apiReachable, true);
  assert.equal(recovered.error, null);
});

test("getMoomooCliStatus marks token expired when snapshot probe returns HTTP 401 [AUTH_INVALID]", async () => {
  const status = await getMoomooCliStatus(
    { checkConnectivity: true },
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      now: () => 1794661000 * 1000,
      execFile: (_cmd, args, _opts, cb) => {
        if (args[0] === "version") {
          cb(null, "moomoo version v0.5.0 (darwin/arm64)", "");
          return;
        }
        if (args[0] === "auth") {
          cb(
            null,
            JSON.stringify({
              permissions: { quote: true, trade: false },
              quote_permissions: ["quote:read"],
              token: { expires_at: 1794667899, status: "logged in" },
            }),
            "",
          );
          return;
        }
        if (args[0] === "check") {
          cb(
            null,
            "Key     Value\n------  -----------------------------------------\nToken   valid\nCN API  ok (337 ms) https://webapi.moomoo.com\n",
            "",
          );
          return;
        }
        if (args[0] === "snapshot") {
          const err = Object.assign(new Error("Command failed"), { code: 1 });
          cb(
            err,
            "",
            "Error: get market snapshot: [AUTH_INVALID] API returned HTTP 401\nHint: Run 'moomoo auth login' to authenticate.\n",
          );
          return;
        }
        cb(new Error("Unexpected"), "", "");
      },
    },
  );

  assert.equal(status.installed, true);
  assert.equal(status.loggedIn, false);
  assert.equal(status.expired, true);
  assert.equal(status.status, "expired");
  assert.equal(status.apiReachable, false);
  assert.match(status.error, /401.*AUTH_INVALID/i);
  assert.equal(looksAuthInvalidOutput("[AUTH_INVALID] API returned HTTP 401"), true);
  assert.deepEqual(parseMoomooUpdateHint("Update available: v0.5.0 -> v0.6.0"), {
    latestVersion: "0.6.0",
    updateAvailable: true,
  });
});

test("getMoomooCliStatus handles logged-out non-JSON stderr and timeout errors safely", async () => {
  const loggedOut = await getMoomooCliStatus(
    {},
    {
      binaryPath: "/usr/local/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, args, _opts, cb) => {
        if (args[0] === "version") {
          cb(null, "moomoo version v0.5.0 (darwin/arm64)", "");
          return;
        }
        const err = Object.assign(new Error("Command failed"), { code: 1 });
        cb(err, "", "Error: not logged in; run moomoo auth login");
      },
    },
  );
  assert.equal(loggedOut.installed, true);
  assert.equal(loggedOut.status, "logged_out");
  assert.equal(loggedOut.loggedIn, false);
  assert.equal(loggedOut.error, null);

  const timedOut = await getMoomooCliStatus(
    { timeoutMs: 1200 },
    {
      binaryPath: "/usr/local/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, args, _opts, cb) => {
        if (args[0] === "version") {
          cb(null, "moomoo version v0.5.0 (darwin/arm64)", "");
          return;
        }
        const err = Object.assign(new Error("ETIMEDOUT"), { killed: true });
        cb(err, "", "");
      },
    },
  );
  assert.equal(timedOut.status, "error");
  assert.equal(timedOut.loggedIn, false);
  assert.match(timedOut.error, /timed out after 1200ms/);

  assert.equal(
    sanitizeErrorMessage("Authorization: Bearer abc.def.ghi token=secret123"),
    "Authorization: Bearer [REDACTED] token=[REDACTED]",
  );
});

test("electron main.js and preload.js wire ib:getMoomooCliStatus and ib:updateMoomooCli with trusted sender guard", () => {
  const mainSource = fs.readFileSync(path.join(__dirname, "../main.js"), "utf8");
  const preloadSource = fs.readFileSync(path.join(__dirname, "../preload.js"), "utf8");

  assert.match(
    mainSource,
    /ipcMain\.handle\("ib:getMoomooCliStatus",\s*\(event,\s*options\s*=\s*\{\}\)\s*=>\s*\{\s*assertTrustedSender\(event\);\s*return\s+getMoomooCliStatus\(\{\s*checkConnectivity:\s*Boolean\(options\?\.checkConnectivity\),\s*\}\);\s*\}\);/s,
  );
  assert.match(
    mainSource,
    /ipcMain\.handle\("ib:updateMoomooCli",\s*\(event\)\s*=>\s*\{\s*assertTrustedSender\(event\);\s*return\s+updateMoomooCli\(\);\s*\}\);/s,
  );
  assert.match(
    mainSource,
    /ipcMain\.handle\("ib:loginMoomooCli",\s*\(event\)\s*=>\s*\{\s*assertTrustedSender\(event\);\s*return\s+loginMoomooCli\(\);\s*\}\);/s,
  );
  assert.match(
    preloadSource,
    /getMoomooCliStatus:\s*\(options\)\s*=>\s*ipcRenderer\.invoke\("ib:getMoomooCliStatus",\s*options\),/,
  );
  assert.match(
    preloadSource,
    /updateMoomooCli:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ib:updateMoomooCli"\),/,
  );
  assert.match(
    preloadSource,
    /loginMoomooCli:\s*\(\)\s*=>\s*ipcRenderer\.invoke\("ib:loginMoomooCli"\),/,
  );
});

test("loginMoomooCli invokes moomoo auth login and handles missing binary or failure safely", async () => {
  const calls = [];
  const okRes = await loginMoomooCli(
    {},
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, args, _opts, cb) => {
        calls.push(args);
        cb(null, "Logged in successfully\n", "");
      },
    },
  );
  assert.equal(okRes.ok, true);
  assert.deepEqual(calls, [["auth", "login", "--client-name", "Inversion Desktop"]]);

  const missingRes = await loginMoomooCli({}, { binaryPath: null });
  assert.equal(missingRes.ok, false);
  assert.match(missingRes.message, /未检测到/);

  const failedRes = await loginMoomooCli(
    {},
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, _args, _opts, cb) => {
        const err = Object.assign(new Error("Command failed"), { code: 1 });
        cb(err, "", "Authorization: Bearer secret123 login cancelled by user\n");
      },
    },
  );
  assert.equal(failedRes.ok, false);
  assert.match(failedRes.message, /Bearer \[REDACTED\] login cancelled by user/);

  const timedOutRes = await loginMoomooCli(
    { timeoutMs: 5000 },
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, _args, _opts, cb) => {
        const err = Object.assign(new Error("ETIMEDOUT"), { killed: true });
        cb(err, "", "");
      },
    },
  );
  assert.equal(timedOutRes.ok, false);
  assert.match(timedOutRes.message, /登录超时 \(5s\)/);
});

test("updateMoomooCli upgrades binary, handles up-to-date, and reports errors safely", async () => {
  let versionStep = 0;
  const upgraded = await updateMoomooCli(
    {},
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, args, _opts, cb) => {
        if (args[0] === "version") {
          versionStep += 1;
          cb(null, versionStep === 1 ? "moomoo version v0.5.0" : "moomoo version v0.6.0", "");
          return;
        }
        if (args[0] === "update") {
          cb(null, "Updated moomoo v0.5.0 -> v0.6.0\n", "");
          return;
        }
        cb(new Error("Unexpected"), "", "");
      },
    },
  );
  assert.equal(upgraded.ok, true);
  assert.equal(upgraded.updated, true);
  assert.equal(upgraded.upToDate, false);
  assert.equal(upgraded.previousVersion, "0.5.0");
  assert.equal(upgraded.currentVersion, "0.6.0");

  const upToDate = await updateMoomooCli(
    {},
    {
      binaryPath: "/Users/tester/.moomoo/bin/moomoo",
      existsSync: () => true,
      execFile: (_cmd, args, _opts, cb) => {
        if (args[0] === "version") {
          cb(null, "moomoo version v0.6.0", "");
          return;
        }
        if (args[0] === "update") {
          cb(null, "Already up to date (v0.6.0)\n", "");
          return;
        }
        cb(new Error("Unexpected"), "", "");
      },
    },
  );
  assert.equal(upToDate.ok, true);
  assert.equal(upToDate.updated, false);
  assert.equal(upToDate.upToDate, true);

  const missing = await updateMoomooCli({}, { binaryPath: null });
  assert.equal(missing.ok, false);
  assert.match(missing.message, /未检测到/);
});
