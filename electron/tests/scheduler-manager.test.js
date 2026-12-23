const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createScreenerManager } = require("../lib/screener-manager");
const { createSchedulerLogStore } = require("../lib/scheduler-log-store");
const { normalizeMaxConcurrency } = require("../lib/scheduler-config");
const {
  createSchedulerManager,
  formatLocalSlot,
  normalizeSchedulerScope,
  normalizeSchedulerSettings,
  resolveScopeSymbols,
  shouldTriggerAt,
} = require("../lib/scheduler-manager");

function createFakeChildProcess({ stdoutText = "", stderrText = "", exitCode = 0, delayMs = 0 } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.kill = (sig = "SIGTERM") => {
    child.killed = true;
    child.signalCode = sig;
    child.emit("close", null, sig);
    return true;
  };
  if (delayMs >= 0) {
    setTimeout(() => {
      if (child.killed) return;
      if (stdoutText) child.stdout.emit("data", Buffer.from(stdoutText, "utf8"));
      if (stderrText) child.stderr.emit("data", Buffer.from(stderrText, "utf8"));
      child.exitCode = exitCode;
      child.emit("close", exitCode, null);
    }, delayMs);
  }
  return child;
}

function makeTempProjectFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sched-test-"));
  const userData = path.join(root, "userData");
  const dataDir = path.join(root, "data");
  const pyBin = path.join(root, ".venv", process.platform === "win32" ? "Scripts" : "bin");
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(pyBin, { recursive: true });
  const fakePython = path.join(pyBin, process.platform === "win32" ? "python.exe" : "python");
  fs.writeFileSync(fakePython, "#!/bin/sh\n", "utf8");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, userData, dataDir, fakePython };
}

test("shouldTriggerAt enforces enabled, weekday/daily/weekly rules, and duplicate slot protection", () => {
  const base = normalizeSchedulerSettings({
    enabled: true,
    scheduleType: "weekdays",
    timeLocal: "07:30",
    weeklyDay: 6,
  });
  // Monday 2026-04-06 07:30 local
  const monMorning = new Date(2026, 3, 6, 7, 30, 0);
  const satMorning = new Date(2026, 3, 4, 7, 30, 0);
  const monWrongMin = new Date(2026, 3, 6, 7, 31, 0);

  assert.equal(shouldTriggerAt({ ...base, enabled: false }, monMorning, null), false);
  assert.equal(shouldTriggerAt(base, monMorning, null), true);
  assert.equal(shouldTriggerAt(base, monWrongMin, null), false);
  assert.equal(shouldTriggerAt(base, satMorning, null), false);

  const slot = formatLocalSlot(monMorning).slotKey;
  assert.equal(shouldTriggerAt(base, monMorning, slot), false);

  const weekly = normalizeSchedulerSettings({ ...base, scheduleType: "weekly", weeklyDay: 6 });
  assert.equal(shouldTriggerAt(weekly, satMorning, null), true);
  assert.equal(shouldTriggerAt(weekly, monMorning, null), false);

  const daily = normalizeSchedulerSettings({ ...base, scheduleType: "daily" });
  assert.equal(shouldTriggerAt(daily, satMorning, null), true);
});

test("schedulerManager saveSettings clamps values and enforces private mode", (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
  });

  const saved = manager.saveSettings({
    enabled: true,
    scheduleType: "weekly",
    timeLocal: "21:45",
    weeklyDay: 5,
    cli: "codex",
    maxSymbolsPerRun: 99,
    maxConcurrency: 9,
    effort: "high",
    autoRefreshScreener: false,
  });

  assert.equal(saved.enabled, true);
  assert.equal(saved.scheduleType, "weekly");
  assert.equal(saved.timeLocal, "21:45");
  assert.equal(saved.weeklyDay, 5);
  assert.equal(saved.cli, "codex");
  // Invalid out-of-range 99 falls back to default 10
  assert.equal(saved.maxSymbolsPerRun, 10);
  // Invalid out-of-range 9 falls back to default 2
  assert.equal(saved.maxConcurrency, 2);
  assert.equal(saved.autoRefreshScreener, false);

  assert.equal(manager.saveSettings({ maxConcurrency: 0 }).maxConcurrency, 2);
  assert.equal(manager.saveSettings({ maxConcurrency: 1.5 }).maxConcurrency, 2);
  assert.equal(manager.saveSettings({ maxConcurrency: 3 }).maxConcurrency, 3);
  assert.equal(manager.saveSettings({ maxConcurrency: 4 }).maxConcurrency, 4);
  assert.equal(manager.saveSettings({ maxConcurrency: 1 }).maxConcurrency, 1);
  // Restore invalid test back to previous valid 1
  assert.equal(manager.saveSettings({ maxConcurrency: 99 }).maxConcurrency, 1);
  assert.equal(normalizeMaxConcurrency("3", 2), 3);
  assert.equal(normalizeMaxConcurrency(" 2 ", 1), 2);
  for (const invalid of ["-1", "1e2", "0", "5", true, false, null, undefined, NaN, Infinity, {}]) {
    assert.equal(normalizeMaxConcurrency(invalid, 3), 3);
  }
  manager.saveSettings({ maxConcurrency: 2 });
  const restored = manager.getSettings();

  const settingsFile = path.join(userData, "scheduler-settings.json");
  assert.equal(fs.existsSync(settingsFile), true);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(settingsFile).mode & 0o777, 0o600);
  }
  assert.deepEqual(manager.getSettings(), restored);
});

test("schedulerManager runNow handles dryRun and bounded agent execution + screener refresh", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const promptCalls = [];
  const refreshCalls = [];
  const events = [];

  const detectionPayload = {
    status: "OK",
    symbols: ["NVDA", "AAPL", "MSFT"],
    due: [
      { symbol: "NVDA", reason: "NEW_QUARTER_FILING", target_period: "FY2026Q1", period_end: "2026-04-26" },
      { symbol: "AAPL", reason: "NEW_8K_EARNINGS_RELEASE", target_period: "8-K (2026-05-01)", period_end: "2026-03-31" },
    ],
    up_to_date: [{ symbol: "MSFT" }],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    screenerManager: {
      refresh: async (opts) => {
        refreshCalls.push(opts);
        return { ok: true, symbolCount: 3 };
      },
    },
    sendEvent: (ev) => events.push(ev),
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async (args) => {
          promptCalls.push(args);
          if (args.runId.includes("_earnings_watch_GOOGL")) {
            const repDir = path.join(dataDir, "earnings", "reports", "GOOGL");
            fs.mkdirSync(repDir, { recursive: true });
            fs.writeFileSync(path.join(repDir, "GOOGL_2026Q3.md"), "# New GOOGL Report\n", "utf8");
          }
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () => createFakeChildProcess({ stdoutText: `${JSON.stringify(detectionPayload)}\n`, exitCode: 0 }),
  });

  manager.saveSettings({ maxSymbolsPerRun: 1, autoRefreshScreener: true });

  // Dry run never launches runner or screener refresh
  const dryRes = await manager.runNow({ dryRun: true });
  assert.equal(dryRes.ok, true);
  assert.deepEqual(dryRes.record.dueSymbols, ["NVDA", "AAPL"]);
  assert.deepEqual(dryRes.record.skippedSymbols, ["AAPL"]);
  assert.equal(promptCalls.length, 0);
  assert.equal(refreshCalls.length, 0);

  // Live run processes maxSymbolsPerRun=1 (NVDA), skips AAPL, refreshes screener
  const liveRes = await manager.runNow({ dryRun: false });
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.record.status, "completed");
  assert.deepEqual(liveRes.record.completedSymbols, ["NVDA"]);
  assert.deepEqual(liveRes.record.skippedSymbols, ["AAPL"]);
  assert.equal(liveRes.record.screenerRefreshed, true);
  assert.equal(promptCalls.length, 1);
  assert.match(promptCalls[0].prompt, /NVDA/);
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0].symbols, null);
  assert.ok(events.some((e) => e.type === "finished"));
  assert.equal(manager.getStatus().recentRuns.length, 2);
});

test("schedulerManager stopRun aborts an active run cleanly", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const events = [];
  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    sendEvent: (ev) => events.push(ev),
    spawnImpl: () => createFakeChildProcess({ delayMs: -1 }),
  });

  const runPromise = manager.runNow({ dryRun: true });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(manager.getStatus().running, true);
  assert.equal(manager.stopRun(), true);

  const finished = await runPromise;
  assert.equal(finished.record.status, "cancelled");
  assert.equal(manager.getStatus().running, false);
  assert.ok(events.some((e) => e.type === "status" && e.state?.phase === "cancelling"));
});

test("schedulerManager stopRun aborts during async credential lookup and running_agents", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let resolveCreds;
  let spawnCount = 0;
  const credEvents = [];
  const credManager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: {
      omdoCredentialEnvironment: () =>
        new Promise((resolve) => {
          resolveCreds = resolve;
        }),
    },
    sendEvent: (ev) => credEvents.push(ev),
    spawnImpl: () => {
      spawnCount += 1;
      return createFakeChildProcess({ delayMs: -1 });
    },
  });

  const credRunPromise = credManager.runNow({ dryRun: false, symbols: ["NVDA"] });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(credManager.stopRun(), true);
  resolveCreds({});

  const credFinished = await credRunPromise;
  assert.equal(credFinished.record.status, "cancelled");
  assert.equal(spawnCount, 0);
  assert.ok(credEvents.some((e) => e.type === "status" && e.state?.phase === "cancelling"));

  // Part 2: abort during running_agents (pending AgyRunner prompt)
  const agentEvents = [];
  let rejectAgentRun;
  let abortedSubRunId = null;
  const agentManager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    sendEvent: (ev) => agentEvents.push(ev),
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: () =>
          new Promise((_resolve, reject) => {
            rejectAgentRun = reject;
          }),
        abortRun: (subRunId) => {
          abortedSubRunId = subRunId;
          rejectAgentRun?.(Object.assign(new Error("aborted"), { cancelled: true }));
        },
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({
        stdoutText: `${JSON.stringify({
          status: "OK",
          symbols: ["NVDA"],
          due: [{ symbol: "NVDA", reason: "NEW_QUARTER_FILING", target_period: "2026Q3" }],
          up_to_date: [],
          errors: [],
        })}\n`,
        exitCode: 0,
      }),
  });

  const agentRunPromise = agentManager.runNow({ dryRun: false, symbols: ["NVDA"] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(agentManager.getStatus().running, true);
  assert.equal(agentManager.stopRun(), true);

  const agentFinished = await agentRunPromise;
  assert.equal(agentFinished.record.status, "cancelled");
  assert.ok(abortedSubRunId && abortedSubRunId.endsWith("_earnings_watch_NVDA"));
  assert.ok(agentEvents.some((e) => e.type === "status" && e.state?.phase === "cancelling"));
});

test("createScreenerManager parses JSON output and prevents concurrent refresh", async (t) => {
  const { root, dataDir } = makeTempProjectFixture(t);
  const mgr = createScreenerManager({
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    projectRoot: root,
    spawnImpl: () =>
      createFakeChildProcess({
        stdoutText: `${JSON.stringify({ latest_price_date: "2026-04-01", symbol_count: 2 })}\n`,
        delayMs: 25,
      }),
  });

  const first = mgr.refresh({ symbols: ["NVDA", "AAPL"] });
  const second = await mgr.refresh({ symbols: ["NVDA"] });
  assert.equal(second.ok, false);
  assert.equal(second.inFlight, true);

  const res = await first;
  assert.equal(res.ok, true);
  assert.equal(res.latestPriceDate, "2026-04-01");
  assert.equal(res.symbolCount, 2);
});

test("schedulerManager multi-pipeline run enforces Agy Hydrogen for narrative_pulse and cascades draft thesis", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const promptCalls = [];

  const multiDetection = {
    status: "OK",
    symbols: ["GOOGL"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [{ symbol: "GOOGL", reason: "NEW_QUARTER_FILING", target_period: "2026Q3", period_end: "2026-09-30" }],
        up_to_date: [],
        errors: [],
      },
      narrative_pulse: {
        pipeline: "narrative_pulse",
        due: [{ symbol: "GOOGL", reason: "NO_NARRATIVE_YET" }],
        up_to_date: [],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [],
        up_to_date: [],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async (args) => {
          promptCalls.push(args);
          if (args.runId.includes("_earnings_watch_GOOGL")) {
            const repDir = path.join(dataDir, "earnings", "reports", "GOOGL");
            fs.mkdirSync(repDir, { recursive: true });
            fs.writeFileSync(path.join(repDir, "GOOGL_2026Q3.md"), "# New GOOGL Report\n", "utf8");
          }
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () => createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 }),
  });

  const saved = manager.saveSettings({
    pipelines: {
      narrative_pulse: { enabled: true, scheduleType: "weekly", timeLocal: "20:00", weeklyDay: 0, cli: "agy", model: "gemini-4-hydrogen" },
      thesis_deduction: { enabled: true, triggerMode: "cascade_draft", outputMode: "draft" },
    },
  });
  assert.equal(saved.pipelines.narrative_pulse.newsEngine, "agy_hydrogen");
  assert.equal(saved.pipelines.thesis_deduction.outputMode, "draft");

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL"],
    pipelines: ["earnings_watch", "narrative_pulse", "thesis_deduction"],
  });
  assert.equal(res.ok, true);
  assert.equal(res.record.status, "completed");
  assert.deepEqual(res.record.cascadedDraftSymbols, ["GOOGL"]);
  assert.equal(promptCalls.length, 3);
  assert.match(promptCalls[0].prompt, /Automated Starred Earnings Task/);
  assert.equal(promptCalls[1].model, "gemini-4-hydrogen");
  assert.match(promptCalls[1].prompt, /Agy Hydrogen Web Search/);
  assert.match(promptCalls[2].prompt, /--draft/);
});

test("schedulerManager wraps callback-based CodexRunner.runPrompt and rejects invalid pipelines", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const codexCalls = [];
  const detectionPayload = {
    status: "OK",
    symbols: ["GOOGL"],
    due: [{ symbol: "GOOGL", reason: "NO_LOCAL_REPORT", target_period: "2026Q3" }],
    up_to_date: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
      codexRunner: {
        runPrompt: async (opts) => {
          codexCalls.push(opts);
          assert.equal(typeof opts.onComplete, "function");
          assert.equal(typeof opts.onError, "function");
          opts.onComplete({ text: "done", durationSeconds: 0.1 });
        },
        abortRun: () => {},
        cleanup: () => {},
      },
    }),
    spawnImpl: () => createFakeChildProcess({ stdoutText: `${JSON.stringify(detectionPayload)}\n`, exitCode: 0 }),
  });

  manager.saveSettings({ cli: "codex" });
  const invalidRes = await manager.runNow({ pipelines: ["unknown_pipe"] });
  assert.equal(invalidRes.ok, false);

  const okRes = await manager.runNow({ dryRun: false, symbols: ["GOOGL"] });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.record.status, "completed");
  assert.equal(codexCalls.length, 1);
  assert.equal(codexCalls[0].dataDir, dataDir);
});

test("schedulerManager scope normalization and runNow resolution support starred, all, group, and symbol", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  fs.writeFileSync(path.join(dataDir, "starred.json"), JSON.stringify(["NVDA"]), "utf8");
  fs.writeFileSync(
    path.join(dataDir, "watchlist.json"),
    JSON.stringify({
      groups: [
        { name: "Mag 7", symbols: ["AAPL", "MSFT", "GOOGL"] },
        { name: "EmptyGroup", symbols: [] },
      ],
    }),
    "utf8",
  );

  assert.deepEqual(normalizeSchedulerScope({ type: "group", groupName: "Mag 7" }), {
    type: "group",
    groupName: "Mag 7",
    symbol: "",
  });
  assert.deepEqual(normalizeSchedulerScope({ type: "invalid", symbol: "nvda" }), {
    type: "starred",
    groupName: "",
    symbol: "NVDA",
  });

  const allResolved = resolveScopeSymbols(dataDir, { type: "all" });
  assert.deepEqual(allResolved.symbols, ["NVDA", "AAPL", "MSFT", "GOOGL"]);

  const spawnCalls = [];
  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    spawnImpl: (_bin, args) => {
      spawnCalls.push(args);
      return createFakeChildProcess({
        stdoutText: `${JSON.stringify({ status: "OK", symbols: [], due: [], up_to_date: [], errors: [] })}\n`,
        exitCode: 0,
      });
    },
  });

  // Group scope resolves group symbols
  const groupRes = await manager.runNow({
    dryRun: true,
    scope: { type: "group", groupName: "Mag 7", symbol: "" },
  });
  assert.equal(groupRes.ok, true);
  assert.equal(groupRes.record.scope.type, "group");
  assert.equal(groupRes.record.scope.groupName, "Mag 7");
  assert.ok(spawnCalls[0].includes("--symbols"));
  assert.equal(spawnCalls[0][spawnCalls[0].indexOf("--symbols") + 1], "AAPL,MSFT,GOOGL");

  // All scope unions starred + watchlist
  const allRes = await manager.runNow({
    dryRun: true,
    scope: { type: "all", groupName: "", symbol: "" },
  });
  assert.equal(allRes.ok, true);
  assert.equal(allRes.record.scope.type, "all");
  assert.equal(spawnCalls[1][spawnCalls[1].indexOf("--symbols") + 1], "NVDA,AAPL,MSFT,GOOGL");

  // Symbol scope passes single symbol
  const symRes = await manager.runNow({
    dryRun: true,
    scope: { type: "symbol", groupName: "", symbol: "tsm" },
  });
  assert.equal(symRes.ok, true);
  assert.equal(symRes.record.scope.symbol, "TSM");
  assert.equal(spawnCalls[2][spawnCalls[2].indexOf("--symbols") + 1], "TSM");

  // Empty explicit symbols or empty group fails cleanly without falling back to starred
  const emptyExplicit = await manager.runNow({ dryRun: true, symbols: [] });
  assert.equal(emptyExplicit.ok, false);
  const emptyGroup = await manager.runNow({
    dryRun: true,
    scope: { type: "group", groupName: "EmptyGroup", symbol: "" },
  });
  assert.equal(emptyGroup.ok, false);
});

test("schedulerManager checkDueAndTrigger respects saved scope", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  fs.writeFileSync(
    path.join(dataDir, "watchlist.json"),
    JSON.stringify({ groups: [{ name: "Semis", symbols: ["TSM", "ASML"] }] }),
    "utf8",
  );
  const spawnCalls = [];
  const monMorning = new Date(2026, 3, 6, 7, 30, 0);

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    nowFn: () => monMorning,
    spawnImpl: (_bin, args) => {
      spawnCalls.push(args);
      return createFakeChildProcess({
        stdoutText: `${JSON.stringify({ status: "OK", symbols: ["TSM", "ASML"], due: [], up_to_date: [], errors: [] })}\n`,
        exitCode: 0,
      });
    },
  });

  manager.saveSettings({
    enabled: true,
    scheduleType: "weekdays",
    timeLocal: "07:30",
    scope: { type: "group", groupName: "Semis", symbol: "" },
    autoRefreshScreener: false,
  });

  manager.checkDueAndTrigger();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0][spawnCalls[0].indexOf("--symbols") + 1], "TSM,ASML");
});

test("schedulerManager scoped run preserves full Screener refresh (symbols: null) and logs invalid scheduled scope", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const refreshCalls = [];
  const logs = [];
  const monMorning = new Date(2026, 3, 6, 7, 30, 0);

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    appendLog: (msg) => logs.push(msg),
    nowFn: () => monMorning,
    screenerManager: {
      refresh: async (opts) => {
        refreshCalls.push(opts);
        return { ok: true, symbolCount: 25 };
      },
    },
    runnerFactory: () => ({
      agyRunner: { runPrompt: async () => ({ exitCode: 0 }), abortRun: () => {}, cleanup: () => {} },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({
        stdoutText: `${JSON.stringify({
          status: "OK",
          symbols: ["NVDA"],
          pipelines: {
            earnings_watch: {
              pipeline: "earnings_watch",
              due: [{ symbol: "NVDA", reason: "NEW_QUARTER_FILING", target_period: "2026Q3" }],
              up_to_date: [],
              errors: [],
            },
          },
          due: [],
          errors: [],
        })}\n`,
        exitCode: 0,
      }),
  });

  // Single-symbol manual run with autoRefreshScreener=true must still pass symbols: null to Screener
  const singleRes = await manager.runNow({
    dryRun: false,
    scope: { type: "symbol", groupName: "", symbol: "NVDA" },
    pipelines: ["earnings_watch"],
  });
  assert.equal(singleRes.ok, true);
  assert.equal(refreshCalls.length, 1);
  assert.equal(refreshCalls[0].symbols, null);

  // Deleted group during scheduled trigger must log failure cleanly instead of swallowing
  manager.saveSettings({
    enabled: true,
    scheduleType: "weekdays",
    timeLocal: "07:30",
    scope: { type: "group", groupName: "DeletedGroup", symbol: "" },
  });
  manager.checkDueAndTrigger();
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(logs.some((line) => line.includes("failed:") && line.includes("DeletedGroup")));
});

test("schedulerManager smartSkip skips up_to_date without consuming quota, persists logs, supports force rerun, and rejects traversal runIds", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const executedPrompts = [];
  const emittedEvents = [];

  const multiDetection = {
    status: "OK",
    symbols: ["GOOGL", "NVDA"],
    pipelines: {
      analyst_benchmark: {
        pipeline: "analyst_benchmark",
        due: [{ symbol: "NVDA", reason: "NEW_ANALYST_CONSENSUS" }],
        up_to_date: [{ symbol: "GOOGL", reason: "ANALYST_BENCHMARK_UP_TO_DATE" }],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    sendEvent: (evt) => emittedEvents.push(evt),
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async (opts) => {
          executedPrompts.push(opts);
          opts.onToolCall?.({ toolName: "bash", args: { cmd: "echo ok" } });
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 }),
  });

  manager.saveSettings({
    maxSymbolsPerRun: 1,
    autoRefreshScreener: false,
  });

  // 1. Default smartSkip=true skips GOOGL without consuming maxSymbolsPerRun=1 quota, so NVDA still executes
  const smartRes = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA"],
    pipelines: ["analyst_benchmark"],
  });
  assert.equal(smartRes.ok, true);
  assert.deepEqual(smartRes.record.upToDateSymbols, ["GOOGL"]);
  assert.deepEqual(smartRes.record.dueSymbols, ["NVDA"]);
  assert.deepEqual(smartRes.record.completedSymbols, ["NVDA"]);
  assert.equal(executedPrompts.length, 1);
  assert.match(executedPrompts[0].runId, /_NVDA$/);

  const logsRes = manager.getLogs({ runId: smartRes.record.runId });
  assert.equal(logsRes.ok, true);
  assert.equal(logsRes.runId, smartRes.record.runId);
  assert.ok(
    logsRes.entries.some(
      (entry) => entry.level === "skip" && entry.symbol === "GOOGL" && entry.message.includes("智能跳过"),
    ),
  );
  assert.ok(
    logsRes.entries.some((entry) => entry.level === "tool" && entry.symbol === "NVDA"),
  );
  assert.ok(
    logsRes.entries.some((entry) => entry.level === "success" && entry.symbol === "NVDA"),
  );
  assert.ok(emittedEvents.some((evt) => evt.type === "log" && evt.entry?.symbol === "GOOGL"));

  // Verify default getLogs() returns latest runId logs and rejects traversal
  const latestLogs = manager.getLogs();
  assert.equal(latestLogs.ok, true);
  assert.equal(latestLogs.runId, smartRes.record.runId);
  const badLogs = manager.getLogs({ runId: "../evil" });
  assert.equal(badLogs.ok, false);
  assert.equal(badLogs.error, "INVALID_RUN_ID");

  // 2. smartSkip=false forces rerun of up_to_date GOOGL as well when quota allows
  executedPrompts.length = 0;
  manager.saveSettings({
    maxSymbolsPerRun: 5,
    autoRefreshScreener: false,
  });
  const forceRes = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA"],
    pipelines: ["analyst_benchmark"],
    smartSkip: false,
  });
  assert.equal(forceRes.ok, true);
  assert.deepEqual(forceRes.record.upToDateSymbols, []);
  assert.deepEqual(forceRes.record.completedSymbols, ["NVDA", "GOOGL"]);
  assert.equal(executedPrompts.length, 2);
});

test("schedulerManager legacy single-pipeline smartSkip skips up_to_date without consuming quota and persists logs", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const executedPrompts = [];
  const legacyDetection = {
    status: "OK",
    symbols: ["GOOGL", "NVDA"],
    due: [{ symbol: "NVDA", reason: "NEW_QUARTER_FILING", target_period: "2026Q3" }],
    up_to_date: [{ symbol: "GOOGL", reason: "ALREADY_LATEST" }],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async (opts) => {
          executedPrompts.push(opts);
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({ stdoutText: `${JSON.stringify(legacyDetection)}\n`, exitCode: 0 }),
  });

  manager.saveSettings({
    maxSymbolsPerRun: 1,
    autoRefreshScreener: false,
  });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA"],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.record.upToDateSymbols, ["GOOGL"]);
  assert.deepEqual(res.record.dueSymbols, ["NVDA"]);
  assert.deepEqual(res.record.completedSymbols, ["NVDA"]);
  assert.equal(executedPrompts.length, 1);

  const logs = manager.getLogs({ runId: res.record.runId });
  assert.equal(logs.ok, true);
  assert.ok(logs.entries.some((e) => e.level === "skip" && e.symbol === "GOOGL"));
  assert.ok(logs.entries.some((e) => e.level === "success" && e.symbol === "NVDA"));
});

test("schedulerLogStore pruneOldLogs retains maxLogFiles newest logs and tolerates missing directories", (t) => {
  const { userData } = makeTempProjectFixture(t);
  const missingStore = createSchedulerLogStore({
    runsDir: path.join(userData, "does-not-exist"),
    maxLogFiles: 2,
  });
  assert.doesNotThrow(() => missingStore.pruneOldLogs());

  const runsDir = path.join(userData, "sched-prune");
  const store = createSchedulerLogStore({ runsDir, maxLogFiles: 2 });
  for (const [idx, runId] of ["run_old", "run_mid", "run_new"].entries()) {
    store.appendEntry(runId, {
      id: runId,
      runId,
      timestamp: new Date(1_700_000_000_000 + idx * 1000).toISOString(),
      level: "info",
      pipeline: null,
      symbol: null,
      message: runId,
      detail: null,
    });
    const filePath = path.join(runsDir, "logs", `${runId}.jsonl`);
    const mtime = new Date(1_700_000_000_000 + idx * 10_000);
    fs.utimesSync(filePath, mtime, mtime);
  }

  store.pruneOldLogs();
  const remaining = fs.readdirSync(path.join(runsDir, "logs")).sort();
  assert.deepEqual(remaining, ["run_mid.jsonl", "run_new.jsonl"]);
});

test("schedulerManager skips thesis cascade when upstream artifact hashes are unchanged", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const googlRepDir = path.join(dataDir, "earnings", "reports", "GOOGL");
  fs.mkdirSync(googlRepDir, { recursive: true });
  fs.writeFileSync(path.join(googlRepDir, "GOOGL_2026Q3.md"), "# Stable GOOGL Report\n", "utf8");

  const executedPipelines = [];
  const multiDetection = {
    status: "OK",
    symbols: ["GOOGL"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [{ symbol: "GOOGL", reason: "NEW_8K_EARNINGS_RELEASE", target_period: "2026Q3" }],
        up_to_date: [],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [],
        up_to_date: [{ symbol: "GOOGL", reason: "DRAFT_OR_LATEST_COVERS_BASES" }],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async (opts) => {
          executedPipelines.push(opts.runId);
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 }),
  });

  manager.saveSettings({
    autoRefreshScreener: false,
    pipelines: {
      thesis_deduction: { enabled: true, triggerMode: "cascade_draft", outputMode: "draft" },
    },
  });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL"],
    pipelines: ["earnings_watch", "thesis_deduction"],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.record.cascadedDraftSymbols, []);
  assert.equal(executedPipelines.length, 1);
  assert.match(executedPipelines[0], /_earnings_watch_GOOGL$/);

  const logs = manager.getLogs({ runId: res.record.runId });
  assert.ok(logs.entries.some((e) => e.level === "skip" && e.message.includes("上游产物哈希未变化")));
});

test("schedulerManager overlaps up to 2 concurrent upstream tasks and stopRun cancels all active runners", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let activeCount = 0;
  let maxConcurrent = 0;
  const abortedRunIds = [];

  const multiDetection = {
    status: "OK",
    symbols: ["GOOGL", "NVDA"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [
          { symbol: "GOOGL", reason: "NO_LOCAL_REPORT" },
          { symbol: "NVDA", reason: "NO_LOCAL_REPORT" },
        ],
        up_to_date: [],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  let stopTriggered = false;
  let managerRef = null;
  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: ({ runId }) =>
          new Promise((resolve, reject) => {
            activeCount += 1;
            maxConcurrent = Math.max(maxConcurrent, activeCount);
            if (activeCount === 2 && !stopTriggered) {
              stopTriggered = true;
              setTimeout(() => managerRef?.stopRun(), 10);
            }
            const tId = setTimeout(() => {
              activeCount -= 1;
              resolve({ exitCode: 0 });
            }, 300);
            managerRef._pendingCancels.set(runId, () => {
              clearTimeout(tId);
              activeCount -= 1;
              reject(Object.assign(new Error("aborted"), { cancelled: true }));
            });
          }),
        abortRun: (runId) => {
          abortedRunIds.push(runId);
          managerRef._pendingCancels.get(runId)?.();
        },
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 }),
  });
  manager._pendingCancels = new Map();
  managerRef = manager;
  manager.saveSettings({ autoRefreshScreener: false });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA"],
    pipelines: ["earnings_watch"],
  });
  assert.equal(res.record.status, "cancelled");
  assert.equal(maxConcurrent, 2);
  assert.equal(abortedRunIds.length, 2);
});

test("schedulerManager overlaps same-symbol earnings_watch & narrative_pulse tracks and keeps currentSymbol until both finish", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let activeCount = 0;
  let maxConcurrent = 0;
  let upstreamFinishedCount = 0;
  let thesisStartedAfterUpstream = false;
  let midRunCurrentSymbol = null;

  const multiDetection = {
    status: "OK",
    symbols: ["NVDA"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [{ symbol: "NVDA", reason: "NO_LOCAL_REPORT" }],
        up_to_date: [],
        errors: [],
      },
      narrative_pulse: {
        pipeline: "narrative_pulse",
        due: [{ symbol: "NVDA", reason: "NO_NARRATIVE_YET" }],
        up_to_date: [],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [],
        up_to_date: [],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  let managerRef = null;
  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async ({ runId }) => {
          activeCount += 1;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          try {
            if (runId.includes("_narrative_pulse_")) {
              await new Promise((r) => setTimeout(r, 20));
              const narDir = path.join(dataDir, "research", "narratives", "NVDA");
              fs.mkdirSync(narDir, { recursive: true });
              fs.writeFileSync(
                path.join(narDir, "latest.json"),
                JSON.stringify({ as_of_date: "2026-12-21", content_sha256: "nvda-nar-v1" }),
                "utf8",
              );
              upstreamFinishedCount += 1;
            } else if (runId.includes("_earnings_watch_")) {
              await new Promise((r) => setTimeout(r, 60));
              const repDir = path.join(dataDir, "earnings", "reports", "NVDA");
              fs.mkdirSync(repDir, { recursive: true });
              fs.writeFileSync(path.join(repDir, "NVDA_FY2027Q3.md"), "# NVDA Report\n", "utf8");
              upstreamFinishedCount += 1;
            } else if (runId.includes("_thesis_deduction_")) {
              thesisStartedAfterUpstream = upstreamFinishedCount === 2;
              await new Promise((r) => setTimeout(r, 5));
            }
            return { exitCode: 0 };
          } finally {
            activeCount -= 1;
            if (runId.includes("_narrative_pulse_")) {
              queueMicrotask(() => {
                midRunCurrentSymbol = managerRef?.getStatus().activeRun?.currentSymbol ?? null;
              });
            }
          }
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 }),
  });
  managerRef = manager;
  manager.saveSettings({
    autoRefreshScreener: false,
    pipelines: {
      narrative_pulse: { enabled: true },
      thesis_deduction: { enabled: true, triggerMode: "cascade_draft", outputMode: "draft" },
    },
  });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["NVDA"],
    pipelines: ["earnings_watch", "narrative_pulse", "thesis_deduction"],
  });
  assert.equal(res.ok, true);
  assert.equal(maxConcurrent, 2);
  assert.equal(midRunCurrentSymbol, "NVDA");
  assert.equal(thesisStartedAfterUpstream, true);
  assert.deepEqual(res.record.cascadedDraftSymbols, ["NVDA"]);
});

test("schedulerManager does not cascade EMPTY -> EMPTY when upstream writes no artifacts", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const executed = [];
  const multiDetection = {
    status: "OK",
    symbols: ["TSLA"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [{ symbol: "TSLA", reason: "NO_LOCAL_REPORT" }],
        up_to_date: [],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [],
        up_to_date: [],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async ({ runId }) => {
          executed.push(runId);
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: () =>
      createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 }),
  });
  manager.saveSettings({
    autoRefreshScreener: false,
    pipelines: {
      thesis_deduction: { enabled: true, triggerMode: "cascade_draft", outputMode: "draft" },
    },
  });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["TSLA"],
    pipelines: ["earnings_watch", "thesis_deduction"],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.record.cascadedDraftSymbols, []);
  assert.equal(executed.length, 1);
});

test("schedulerManager handles stopRun cleanly when Worker 1 is in research_bundle and Worker 2 is in agent runner", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const multiDetection = {
    status: "OK",
    symbols: ["GOOGL", "NVDA"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [
          { symbol: "GOOGL", reason: "NO_LOCAL_REPORT" },
          { symbol: "NVDA", reason: "NO_LOCAL_REPORT" },
        ],
        up_to_date: [],
        errors: [],
      },
    },
    due: [],
    errors: [],
  };

  let bundleHanging = false;
  let runnerStarted = false;
  let managerRef = null;
  const maybeStopBoth = () => {
    if (bundleHanging && runnerStarted) {
      setTimeout(() => managerRef?.stopRun(), 5);
    }
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: ({ runId }) =>
          new Promise((resolve, reject) => {
            runnerStarted = true;
            maybeStopBoth();
            const tId = setTimeout(() => resolve({ exitCode: 0 }), 300);
            managerRef._pendingCancels.set(runId, () => {
              clearTimeout(tId);
              reject(Object.assign(new Error("aborted"), { cancelled: true }));
            });
          }),
        abortRun: (runId) => managerRef._pendingCancels.get(runId)?.(),
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      if (args.includes("src.automation.research_bundle") && args.includes("GOOGL")) {
        bundleHanging = true;
        maybeStopBoth();
        return createFakeChildProcess({ stdoutText: "{}\n", exitCode: 0, delayMs: 500 });
      }
      if (args.includes("src.automation.research_bundle") && args.includes("NVDA")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "OK", bundle_path: "/tmp/nvda_bundle.json" })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 });
    },
  });
  manager._pendingCancels = new Map();
  managerRef = manager;
  manager.saveSettings({ autoRefreshScreener: false });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA"],
    pipelines: ["earnings_watch"],
  });
  assert.equal(res.record.status, "cancelled");
  assert.equal(manager.getStatus().running, false);
  assert.equal(manager.getStatus().activeRun, null);
});

test("schedulerManager respects configurable maxConcurrency and per-run override", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let activeCount = 0;
  let peakConcurrent = 0;

  const detection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["NVDA", "GOOGL", "MSFT"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [
          { symbol: "NVDA", reason: "MISSING_EARNINGS", target_period: "FY2027Q3" },
          { symbol: "GOOGL", reason: "MISSING_EARNINGS", target_period: "2026Q3" },
          { symbol: "MSFT", reason: "MISSING_EARNINGS", target_period: "FY2027Q1" },
        ],
        up_to_date: [],
        errors: [],
      },
    },
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async () => {
          activeCount += 1;
          peakConcurrent = Math.max(peakConcurrent, activeCount);
          await new Promise((resolve) => setTimeout(resolve, 25));
          activeCount -= 1;
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      if (args.includes("src.automation.research_bundle")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "OK", bundle_path: "/tmp/bundle.json" })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });

  manager.saveSettings({ autoRefreshScreener: false, maxSymbolsPerRun: 5, maxConcurrency: 1 });
  await manager.runNow({
    dryRun: false,
    symbols: ["NVDA", "GOOGL", "MSFT"],
    pipelines: ["earnings_watch"],
  });
  assert.equal(peakConcurrent, 1);

  peakConcurrent = 0;
  manager.saveSettings({ maxConcurrency: 3 });
  await manager.runNow({
    dryRun: false,
    symbols: ["NVDA", "GOOGL", "MSFT"],
    pipelines: ["earnings_watch"],
  });
  assert.equal(peakConcurrent, 3);

  peakConcurrent = 0;
  await manager.runNow({
    dryRun: false,
    symbols: ["NVDA", "GOOGL", "MSFT"],
    pipelines: ["earnings_watch"],
    maxConcurrency: 99,
  });
  // Invalid per-run override must fall back to saved 3, not default 2
  assert.equal(peakConcurrent, 3);

  peakConcurrent = 0;
  await manager.runNow({
    dryRun: false,
    symbols: ["NVDA", "GOOGL", "MSFT"],
    pipelines: ["earnings_watch"],
    maxConcurrency: 1,
  });
  assert.equal(peakConcurrent, 1);
});

test("schedulerManager legacy single-pipeline respects configurable maxConcurrency", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let activeCount = 0;
  let peakConcurrent = 0;

  const legacyDetection = {
    schema_version: "earnings-detect/v1",
    symbols: ["NVDA", "GOOGL", "MSFT"],
    due: [
      { symbol: "NVDA", reason: "MISSING_EARNINGS", target_period: "FY2027Q3" },
      { symbol: "GOOGL", reason: "MISSING_EARNINGS", target_period: "2026Q3" },
      { symbol: "MSFT", reason: "MISSING_EARNINGS", target_period: "FY2027Q1" },
    ],
    up_to_date: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async () => {
          activeCount += 1;
          peakConcurrent = Math.max(peakConcurrent, activeCount);
          await new Promise((resolve) => setTimeout(resolve, 25));
          activeCount -= 1;
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      if (args.includes("src.automation.research_bundle")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "OK", bundle_path: "/tmp/bundle.json" })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(legacyDetection)}\n`, exitCode: 0 });
    },
  });

  manager.saveSettings({ autoRefreshScreener: false, maxSymbolsPerRun: 5, maxConcurrency: 3 });
  await manager.runNow({
    dryRun: false,
    symbols: ["NVDA", "GOOGL", "MSFT"],
  });
  assert.equal(peakConcurrent, 3);
});

test("schedulerManager tracks per-symbol symbolPipelineStates across live, smartSkip, completed, failed, and cancelled runs", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let midRunStates = null;
  let managerRef = null;

  const detection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["GOOGL", "NVDA", "AAPL"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [
          { symbol: "NVDA", reason: "MISSING_EARNINGS", target_period: "FY2027Q3" },
          { symbol: "AAPL", reason: "MISSING_EARNINGS", target_period: "FY2026Q4" },
        ],
        up_to_date: [{ symbol: "GOOGL", reason: "UP_TO_DATE" }],
        errors: [],
      },
      narrative_pulse: {
        pipeline: "narrative_pulse",
        due: [{ symbol: "NVDA", reason: "MISSING_NARRATIVE", target_period: "LATEST" }],
        up_to_date: [
          { symbol: "GOOGL", reason: "UP_TO_DATE" },
          { symbol: "AAPL", reason: "UP_TO_DATE" },
        ],
        errors: [],
      },
    },
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async ({ runId }) => {
          if (runId.includes("_earnings_watch_NVDA")) {
            midRunStates = structuredClone(managerRef?.getStatus().activeRun?.symbolPipelineStates ?? null);
          }
          if (runId.includes("_earnings_watch_AAPL")) {
            throw new Error("AAPL upstream parse failure");
          }
          await new Promise((resolve) => setTimeout(resolve, 15));
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      if (args.includes("src.automation.research_bundle")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "OK", bundle_path: "/tmp/bundle.json" })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });
  managerRef = manager;
  manager.saveSettings({ autoRefreshScreener: false, maxSymbolsPerRun: 5, maxConcurrency: 1 });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA", "AAPL"],
    pipelines: ["earnings_watch", "narrative_pulse"],
    smartSkip: true,
  });

  // Mid-run activeRun snapshot illuminated NVDA/earnings_watch as running and GOOGL/earnings_watch as skipped
  assert.equal(midRunStates?.NVDA?.earnings_watch, "running");
  assert.equal(midRunStates?.GOOGL?.earnings_watch, "skipped");
  assert.equal(midRunStates?.GOOGL?.narrative_pulse, "skipped");

  // Finished record retains full per-symbol step states
  assert.equal(res.record.status, "partial_error");
  assert.deepEqual(res.record.symbolPipelineStates?.GOOGL, {
    earnings_watch: "skipped",
    narrative_pulse: "skipped",
  });
  assert.deepEqual(res.record.symbolPipelineStates?.NVDA, {
    earnings_watch: "completed",
    narrative_pulse: "completed",
  });
  assert.deepEqual(res.record.symbolPipelineStates?.AAPL, {
    earnings_watch: "failed",
    narrative_pulse: "skipped",
  });

  // Dry run with maxSymbolsPerRun=1 illuminates queued + skipped + deferred cleanly
  manager.saveSettings({ maxSymbolsPerRun: 1 });
  const dryRes = await manager.runNow({
    dryRun: true,
    symbols: ["GOOGL", "NVDA", "AAPL"],
    pipelines: ["earnings_watch"],
    smartSkip: true,
  });
  assert.equal(dryRes.record.symbolPipelineStates?.GOOGL?.earnings_watch, "skipped");
  assert.equal(dryRes.record.symbolPipelineStates?.NVDA?.earnings_watch, "queued");
  assert.equal(dryRes.record.symbolPipelineStates?.AAPL?.earnings_watch, "deferred");
});

test("schedulerManager marks cancelled symbolPipelineStates on stopRun and persists cascaded legacy pipelines", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  let managerRef = null;
  let aborted = false;

  const detection = {
    schema_version: "earnings-detect/v1",
    symbols: ["NVDA", "AMD"],
    due: [
      { symbol: "NVDA", reason: "MISSING_EARNINGS", target_period: "FY2027Q3" },
      { symbol: "AMD", reason: "MISSING_EARNINGS", target_period: "FY2026Q3" },
    ],
    up_to_date: [],
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: ({ runId }) =>
          new Promise((resolve, reject) => {
            if (runId.includes("_earnings_watch_NVDA") && !aborted) {
              aborted = true;
              setTimeout(() => managerRef?.stopRun(), 10);
            }
            const tId = setTimeout(() => resolve({ exitCode: 0 }), 300);
            managerRef._pendingCancels.set(runId, () => {
              clearTimeout(tId);
              reject(Object.assign(new Error("aborted"), { cancelled: true }));
            });
          }),
        abortRun: (runId) => managerRef._pendingCancels.get(runId)?.(),
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      if (args.includes("src.automation.research_bundle")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "OK", bundle_path: "/tmp/bundle.json" })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });
  manager._pendingCancels = new Map();
  managerRef = manager;
  manager.saveSettings({ autoRefreshScreener: false, maxSymbolsPerRun: 5, maxConcurrency: 1 });

  const cancelRes = await manager.runNow({
    dryRun: false,
    symbols: ["NVDA", "AMD"],
  });
  assert.equal(cancelRes.record.status, "cancelled");
  assert.equal(cancelRes.record.symbolPipelineStates?.NVDA?.earnings_watch, "cancelled");
  assert.equal(cancelRes.record.symbolPipelineStates?.AMD?.earnings_watch, "cancelled");

  // Legacy scheduled cascade sets record.pipelines to include thesis_deduction
  const singleCompleted = [];
  const cascadeManager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({}) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async ({ runId }) => {
          singleCompleted.push(runId);
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      if (args.includes("src.automation.research_bundle")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "OK", bundle_path: "/tmp/bundle.json" })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({
        stdoutText: `${JSON.stringify({
          schema_version: "earnings-detect/v1",
          symbols: ["NVDA"],
          due: [{ symbol: "NVDA", reason: "MISSING_EARNINGS", target_period: "FY2027Q3" }],
          up_to_date: [],
          errors: [],
        })}\n`,
        exitCode: 0,
      });
    },
  });
  cascadeManager.saveSettings({
    autoRefreshScreener: false,
    pipelines: { thesis_deduction: { enabled: true, triggerMode: "cascade_draft" } },
  });
  const schedRes = await cascadeManager.runNow({
    dryRun: false,
    symbols: ["NVDA"],
    trigger: "schedule",
  });
  assert.deepEqual(schedRes.record.pipelines, ["earnings_watch", "thesis_deduction"]);
  assert.deepEqual(schedRes.record.symbolPipelineStates?.NVDA, {
    earnings_watch: "completed",
    thesis_deduction: "completed",
  });
});

test("schedulerManager runs auto SEC fact-check after earnings_watch and refresh-local-only before thesis_deduction", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const spawned = [];

  const detection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["AMD"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [{ symbol: "AMD", reason: "NO_LOCAL_REPORT", target_period: "FY2026Q3" }],
        up_to_date: [],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [{ symbol: "AMD", reason: "NO_THESIS_YET", target_period: "FY2026Q3" }],
        up_to_date: [],
        errors: [],
      },
    },
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async ({ runId }) => {
          if (runId.includes("_earnings_watch_AMD")) {
            const repDir = path.join(dataDir, "earnings", "reports", "AMD");
            fs.mkdirSync(repDir, { recursive: true });
            fs.writeFileSync(path.join(repDir, "AMD_FY2026Q3.md"), "# AMD FY2026Q3\n");
          }
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      spawned.push(args);
      if (args.includes("src.automation.research_bundle")) {
        const localOnly = args.includes("--refresh-local-only");
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({
            status: "OK",
            bundle_path: path.join(dataDir, "research", "cache", "AMD_bundle.json"),
            omdo_status: "OK",
            stage0_status: "OK",
            refreshed_local_only: localOnly,
          })}\n`,
          exitCode: 0,
        });
      }
      if (args.includes("data.earnings_fact_check")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({
            status: "passed",
            fiscal_period: "FY2026Q3",
            checked: 7,
            mismatched: 0,
            written: true,
          })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });

  manager.saveSettings({ autoRefreshScreener: false, maxConcurrency: 1 });
  const res = await manager.runNow({
    dryRun: false,
    symbols: ["AMD"],
    pipelines: ["earnings_watch", "thesis_deduction"],
    smartSkip: true,
  });

  assert.equal(res.record.status, "completed");
  const factCheckCalls = spawned.filter((a) => a.includes("data.earnings_fact_check"));
  assert.equal(factCheckCalls.length, 1);
  assert.ok(factCheckCalls[0].includes("--latest-symbol"));
  assert.ok(factCheckCalls[0].includes("AMD"));
  assert.ok(factCheckCalls[0].includes("--write"));

  const bundleCalls = spawned.filter((a) => a.includes("src.automation.research_bundle"));
  assert.equal(bundleCalls.length, 2);
  assert.equal(bundleCalls[0].includes("--refresh-local-only"), false);
  assert.equal(bundleCalls[1].includes("--refresh-local-only"), true);
});

test("schedulerManager skips --refresh-local-only for unchanged symbols, logs missing_evidence warnings, and handles stopRun cleanly", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const spawned = [];
  const unhandledRejections = [];
  const onUnhandled = (err) => unhandledRejections.push(err);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => {
    process.off("unhandledRejection", onUnhandled);
  });

  // Pre-seed NVDA with an existing earnings report (and do NOT modify it in earnings_watch) so upstream hash is unchanged
  const nvdaRepDir = path.join(dataDir, "earnings", "reports", "NVDA");
  fs.mkdirSync(nvdaRepDir, { recursive: true });
  fs.writeFileSync(path.join(nvdaRepDir, "NVDA_FY2027Q3.md"), "# NVDA unchanged\n");

  const multiDetection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["GOOGL", "NVDA"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [
          { symbol: "GOOGL", reason: "NO_LOCAL_REPORT", target_period: "FY2026Q3" },
          { symbol: "NVDA", reason: "REFRESH", target_period: "FY2027Q3" },
        ],
        up_to_date: [],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [],
        up_to_date: [],
        errors: [],
      },
    },
    errors: [],
  };

  let stopManagerRef = null;
  let releasePendingRefresh = null;

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async ({ runId }) => {
          // Only GOOGL creates a new earnings report (hash changes); NVDA stays unchanged
          if (runId.includes("_earnings_watch_GOOGL")) {
            const gDir = path.join(dataDir, "earnings", "reports", "GOOGL");
            fs.mkdirSync(gDir, { recursive: true });
            fs.writeFileSync(path.join(gDir, "GOOGL_FY2026Q3.md"), "# GOOGL new report\n");
          }
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      spawned.push(args);
      if (args.includes("src.automation.research_bundle")) {
        const sym = args[args.indexOf("--data-dir") + 2];
        const localOnly = args.includes("--refresh-local-only");
        if (localOnly && sym === "GOOGL") {
          // Hold this child open so stopRun() cancels while thesis_deduction is awaiting bundle refresh
          const child = createFakeChildProcess({ delayMs: -1 });
          releasePendingRefresh = () => {
            child.kill("SIGTERM");
          };
          setTimeout(() => stopManagerRef?.stopRun(), 15);
          return child;
        }
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({
            status: "OK",
            bundle_path: path.join(dataDir, "research", "cache", `${sym}_bundle.json`),
            omdo_status: "OK",
            stage0_status: "OK",
            refreshed_local_only: localOnly,
          })}\n`,
          exitCode: 0,
        });
      }
      if (args.includes("data.earnings_fact_check")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "missing_evidence", written: false })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(multiDetection)}\n`, exitCode: 0 });
    },
  });
  stopManagerRef = manager;

  manager.saveSettings({
    autoRefreshScreener: false,
    maxConcurrency: 1,
    pipelines: {
      earnings_watch: { enabled: true },
      thesis_deduction: { enabled: true, triggerMode: "cascade_draft" },
    },
  });

  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "NVDA"],
    pipelines: ["earnings_watch", "thesis_deduction"],
    smartSkip: true,
  });

  // Give the event loop a tick to catch any floating Promise rejections
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(unhandledRejections.length, 0);
  assert.equal(res.record.status, "cancelled");
  assert.equal(typeof releasePendingRefresh, "function");

  // Unchanged symbol NVDA must NOT have received a --refresh-local-only call
  const nvdaLocalRefreshes = spawned.filter(
    (a) => a.includes("src.automation.research_bundle") && a.includes("NVDA") && a.includes("--refresh-local-only"),
  );
  assert.equal(nvdaLocalRefreshes.length, 0);

  // missing_evidence from earnings_fact_check must have logged a warning
  const logs = manager.getLogs({ runId: res.record.runId });
  assert.ok(
    logs.entries.some((e) => e.level === "warn" && e.message.includes("未找到 financial-facts.json")),
  );
});

test("schedulerManager auto-backfills missing fact-check.json on smartSkip without running LLM turns", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const spawned = [];
  let llmRuns = 0;

  // GOOGL has paired report + financial-facts.json WITHOUT fact-check.json -> should backfill
  const gEvDir = path.join(dataDir, "earnings", "evidence", "GOOGL_2026Q3");
  const gRepDir = path.join(dataDir, "earnings", "reports", "GOOGL");
  fs.mkdirSync(gEvDir, { recursive: true });
  fs.mkdirSync(gRepDir, { recursive: true });
  fs.writeFileSync(path.join(gEvDir, "financial-facts.json"), "{}");
  fs.writeFileSync(path.join(gRepDir, "GOOGL_2026Q3.md"), "# GOOGL\n");

  // MSFT already has fact-check.json -> should NOT backfill
  const mEvDir = path.join(dataDir, "earnings", "evidence", "MSFT_FY2027Q1");
  const mRepDir = path.join(dataDir, "earnings", "reports", "MSFT");
  fs.mkdirSync(mEvDir, { recursive: true });
  fs.mkdirSync(mRepDir, { recursive: true });
  fs.writeFileSync(path.join(mEvDir, "financial-facts.json"), "{}");
  fs.writeFileSync(path.join(mEvDir, "fact-check.json"), '{"status":"passed"}');
  fs.writeFileSync(path.join(mRepDir, "MSFT_FY2027Q1.md"), "# MSFT\n");

  const detection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["GOOGL", "MSFT"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [],
        up_to_date: [
          { symbol: "GOOGL", reason: "UP_TO_DATE" },
          { symbol: "MSFT", reason: "UP_TO_DATE" },
        ],
        errors: [],
      },
    },
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async () => {
          llmRuns += 1;
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      spawned.push(args);
      if (args.includes("data.earnings_fact_check")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({ status: "passed", fiscal_period: "2026Q3", checked: 4, mismatched: 0, written: true })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });

  manager.saveSettings({ autoRefreshScreener: false });
  const res = await manager.runNow({
    dryRun: false,
    symbols: ["GOOGL", "MSFT"],
    pipelines: ["earnings_watch"],
    smartSkip: true,
  });
  assert.equal(res.record.status, "completed");
  assert.equal(llmRuns, 0);

  const fcCalls = spawned.filter((a) => a.includes("data.earnings_fact_check"));
  assert.equal(fcCalls.length, 1);
  assert.ok(fcCalls[0].includes("GOOGL"));
  assert.equal(fcCalls[0].includes("MSFT"), false);
});

test("schedulerManager smartSkip backfill respects single-quarter precedence over _TTM and rejects symlinked reports root", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const spawned = [];

  // NVDA has an audited single-quarter folder + a newer-mtime _TTM folder without fact-check.json -> must NOT trigger infinite backfill
  const qDir = path.join(dataDir, "earnings", "evidence", "NVDA_FY2027Q2");
  const ttmDir = path.join(dataDir, "earnings", "evidence", "NVDA_FY2027Q2_TTM");
  const repDir = path.join(dataDir, "earnings", "reports", "NVDA");
  fs.mkdirSync(qDir, { recursive: true });
  fs.mkdirSync(ttmDir, { recursive: true });
  fs.mkdirSync(repDir, { recursive: true });
  fs.writeFileSync(
    path.join(qDir, "financial-facts.json"),
    JSON.stringify({ period_end: "2026-07-26", scope: "quarter" }),
  );
  fs.writeFileSync(path.join(qDir, "fact-check.json"), '{"status":"passed"}');
  fs.writeFileSync(path.join(repDir, "NVDA_FY2027Q2.md"), "# Q2\n");
  fs.writeFileSync(
    path.join(ttmDir, "financial-facts.json"),
    JSON.stringify({ period_end: "2026-07-26", scope: "ttm" }),
  );
  fs.writeFileSync(path.join(repDir, "NVDA_FY2027Q2_TTM.md"), "# TTM\n");

  const detection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["NVDA"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [],
        up_to_date: [{ symbol: "NVDA", reason: "UP_TO_DATE" }],
        errors: [],
      },
    },
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
    runnerFactory: () => ({
      agyRunner: { runPrompt: async () => ({ exitCode: 0 }), abortRun: () => {}, cleanup: () => {} },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      spawned.push(args);
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });
  manager.saveSettings({ autoRefreshScreener: false });
  const res1 = await manager.runNow({
    dryRun: false,
    symbols: ["NVDA"],
    pipelines: ["earnings_watch"],
    smartSkip: true,
  });
  assert.equal(res1.record.status, "completed");
  assert.equal(spawned.filter((a) => a.includes("data.earnings_fact_check")).length, 0);

  // Symlinked earnings/reports root must be rejected cleanly (never backfill across symlink)
  const symData = path.join(root, "sym_data");
  fs.mkdirSync(path.join(symData, "earnings", "evidence", "AMD_2026Q1"), { recursive: true });
  fs.writeFileSync(
    path.join(symData, "earnings", "evidence", "AMD_2026Q1", "financial-facts.json"),
    JSON.stringify({ period_end: "2026-03-31", scope: "quarter" }),
  );
  const externalReports = path.join(root, "external_reports");
  fs.mkdirSync(path.join(externalReports, "AMD"), { recursive: true });
  fs.writeFileSync(path.join(externalReports, "AMD", "AMD_2026Q1.md"), "# AMD\n");
  fs.symlinkSync(externalReports, path.join(symData, "earnings", "reports"));

  const spawned2 = [];
  const managerSym = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => symData },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
    runnerFactory: () => ({
      agyRunner: { runPrompt: async () => ({ exitCode: 0 }), abortRun: () => {}, cleanup: () => {} },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      spawned2.push(args);
      return createFakeChildProcess({
        stdoutText: `${JSON.stringify({
          schema_version: "pipeline-detect/v1",
          symbols: ["AMD"],
          pipelines: {
            earnings_watch: { pipeline: "earnings_watch", due: [], up_to_date: [{ symbol: "AMD" }], errors: [] },
          },
          errors: [],
        })}\n`,
        exitCode: 0,
      });
    },
  });
  managerSym.saveSettings({ autoRefreshScreener: false });
  await managerSym.runNow({
    dryRun: false,
    symbols: ["AMD"],
    pipelines: ["earnings_watch"],
    smartSkip: true,
  });
  assert.equal(spawned2.filter((a) => a.includes("data.earnings_fact_check")).length, 0);
});

test("schedulerManager skips ETF_NOT_APPLICABLE even with smartSkip false and illuminates skipped state", async (t) => {
  const { root, userData, dataDir } = makeTempProjectFixture(t);
  const spawned = [];
  let llmRuns = 0;

  // Seed leftover un-audited SMH evidence/report to prove ETF skip never triggers SEC backfill
  const smhEv = path.join(dataDir, "earnings", "evidence", "SMH_2026Q3");
  const smhRep = path.join(dataDir, "earnings", "reports", "SMH");
  fs.mkdirSync(smhEv, { recursive: true });
  fs.mkdirSync(smhRep, { recursive: true });
  fs.writeFileSync(path.join(smhEv, "financial-facts.json"), "{}");
  fs.writeFileSync(path.join(smhRep, "SMH_2026Q3.md"), "# SMH\n");

  const detection = {
    schema_version: "pipeline-detect/v1",
    symbols: ["SMH"],
    pipelines: {
      earnings_watch: {
        pipeline: "earnings_watch",
        due: [],
        up_to_date: [],
        skipped: [{ symbol: "SMH", state: "SKIPPED_ETF", reason: "ETF_NOT_APPLICABLE" }],
        errors: [],
      },
      analyst_benchmark: {
        pipeline: "analyst_benchmark",
        due: [],
        up_to_date: [],
        skipped: [{ symbol: "SMH", state: "SKIPPED_ETF", reason: "ETF_NOT_APPLICABLE" }],
        errors: [],
      },
      narrative_pulse: {
        pipeline: "narrative_pulse",
        due: [],
        up_to_date: [],
        skipped: [{ symbol: "SMH", state: "SKIPPED_ETF", reason: "ETF_NOT_APPLICABLE" }],
        errors: [],
      },
      thesis_deduction: {
        pipeline: "thesis_deduction",
        due: [],
        up_to_date: [],
        skipped: [{ symbol: "SMH", state: "SKIPPED_ETF", reason: "ETF_NOT_APPLICABLE" }],
        errors: [],
      },
    },
    errors: [],
  };

  const manager = createSchedulerManager({
    app: { getPath: () => userData },
    projectRoot: root,
    runtime: { dataDir: () => dataDir },
    settingsStore: { omdoCredentialEnvironment: async () => ({ OMDO_API_KEY: "test-key" }) },
    runnerFactory: () => ({
      agyRunner: {
        runPrompt: async () => {
          llmRuns += 1;
          return { exitCode: 0 };
        },
        abortRun: () => {},
        cleanup: () => {},
      },
      codexRunner: { runPrompt: async () => {}, abortRun: () => {}, cleanup: () => {} },
    }),
    spawnImpl: (_bin, args) => {
      spawned.push(args);
      if (args.includes("src.automation.earnings_detector")) {
        return createFakeChildProcess({
          stdoutText: `${JSON.stringify({
            status: "OK",
            symbols: ["SMH"],
            due: [],
            up_to_date: [],
            skipped: [{ symbol: "SMH", state: "SKIPPED_ETF", reason: "ETF_NOT_APPLICABLE" }],
            errors: [],
          })}\n`,
          exitCode: 0,
        });
      }
      return createFakeChildProcess({ stdoutText: `${JSON.stringify(detection)}\n`, exitCode: 0 });
    },
  });

  manager.saveSettings({ autoRefreshScreener: false });
  const res = await manager.runNow({
    dryRun: false,
    symbols: ["SMH"],
    pipelines: ["earnings_watch", "analyst_benchmark", "narrative_pulse", "thesis_deduction"],
    smartSkip: false,
  });

  assert.equal(res.record.status, "completed");
  assert.equal(llmRuns, 0);
  assert.equal(spawned.filter((a) => a.includes("src.automation.research_bundle")).length, 0);
  assert.equal(spawned.filter((a) => a.includes("data.earnings_fact_check")).length, 0);
  assert.deepEqual(res.record.skippedEtfSymbols, ["SMH"]);
  assert.deepEqual(res.record.symbolPipelineStates?.SMH, {
    earnings_watch: "skipped",
    analyst_benchmark: "skipped",
    narrative_pulse: "skipped",
    thesis_deduction: "skipped",
  });
  const logs = manager.getLogs({ runId: res.record.runId });
  assert.ok(logs.entries.some((e) => e.level === "skip" && e.message.includes("跳过 ETF 标的 SMH")));

  // Legacy single-pipeline (pipelines: null) + dryRun: true also illuminates skipped + counts skippedEtfSymbols
  const dryLegacy = await manager.runNow({
    dryRun: true,
    symbols: ["SMH"],
    pipelines: null,
  });
  assert.equal(dryLegacy.record.status, "completed");
  assert.deepEqual(dryLegacy.record.skippedEtfSymbols, ["SMH"]);
  assert.deepEqual(dryLegacy.record.symbolPipelineStates?.SMH, {
    earnings_watch: "skipped",
  });
});
