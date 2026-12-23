const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { AgyRunner, normalizeEffort, resolveAgyModel } = require("./agy-runner");
const { CodexRunner } = require("./codex-runner");
const {
  DEFAULT_PIPELINE_SETTINGS,
  DEFAULT_SCHEDULER_SCOPE,
  DEFAULT_SCHEDULER_SETTINGS,
  PIPELINE_ORDER,
  buildAnalystBenchmarkPrompt,
  buildEarningsAutomationPrompt,
  buildNarrativePulsePrompt,
  buildPipelinePrompt,
  buildThesisDeductionDraftPrompt,
  formatLocalSlot,
  formatScopeLabel,
  normalizeMaxConcurrency,
  normalizeSchedulerScope,
  normalizeSchedulerSettings,
  resolveScopeSymbols,
  runWithConcurrency,
  sanitizeSymbolList,
  selectCandidatesWithSmartSkip,
  shouldTriggerAt,
  snapshotUpstreamHashes,
} = require("./scheduler-config");
const { resolveProjectPythonPath } = require("./screener-manager");
const {
  applyDetectionToSymbolPipelineStates,
  atomicWritePrivateJson,
  buildInitialSymbolPipelineStates,
  buildToolCallLogPayload,
  cloneSymbolPipelineStates,
  createInitialRunRecord,
  createSchedulerLogStore,
  finalizeRecordStatus,
  handleRunError,
  logDetectionSummary,
  logDetectorErrors,
  markUnfinishedStatesCancelled,
} = require("./scheduler-log-store");
const { credentialSafeEnvironment } = require("./settings-store");

function symbolNeedsFactCheckBackfill(dataDir, symbol) {
  const cleanSym = String(symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(cleanSym) || cleanSym.includes("..")) return false;
  const earningsRoot = path.join(dataDir, "earnings");
  const evidenceRoot = path.join(earningsRoot, "evidence");
  const reportsRoot = path.join(earningsRoot, "reports");
  const reportsDir = path.join(reportsRoot, cleanSym);
  try {
    const realRoot = fs.realpathSync(dataDir);
    const isWithinRoot = (targetPath) => {
      const resolvedTarget = fs.realpathSync(targetPath);
      const rel = path.relative(realRoot, resolvedTarget);
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    };
    if (
      fs.lstatSync(earningsRoot).isSymbolicLink() ||
      fs.lstatSync(evidenceRoot).isSymbolicLink() ||
      fs.lstatSync(reportsRoot).isSymbolicLink() ||
      !fs.statSync(evidenceRoot).isDirectory() ||
      !fs.existsSync(reportsDir) ||
      fs.lstatSync(reportsDir).isSymbolicLink() ||
      !fs.statSync(reportsDir).isDirectory() ||
      !isWithinRoot(earningsRoot) ||
      !isWithinRoot(evidenceRoot) ||
      !isWithinRoot(reportsRoot) ||
      !isWithinRoot(reportsDir)
    ) {
      return false;
    }
    const prefix = `${cleanSym}_`;
    const paired = [];
    for (const entry of fs.readdirSync(evidenceRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !entry.name.toUpperCase().startsWith(prefix)) {
        continue;
      }
      const evDir = path.join(evidenceRoot, entry.name);
      const factsPath = path.join(evDir, "financial-facts.json");
      const reportPath = path.join(reportsDir, `${entry.name}.md`);
      if (
        !fs.existsSync(factsPath) ||
        fs.lstatSync(factsPath).isSymbolicLink() ||
        !fs.statSync(factsPath).isFile() ||
        !fs.existsSync(reportPath) ||
        fs.lstatSync(reportPath).isSymbolicLink() ||
        !fs.statSync(reportPath).isFile() ||
        !isWithinRoot(evDir) ||
        !isWithinRoot(factsPath) ||
        !isWithinRoot(reportPath)
      ) {
        continue;
      }
      let periodEnd = "";
      let scope = "";
      try {
        const parsed = JSON.parse(fs.readFileSync(factsPath, "utf8"));
        if (parsed && typeof parsed === "object") {
          const rawPe = String(parsed.period_end || "").trim().slice(0, 10);
          if (/^\d{4}-\d{2}-\d{2}$/.test(rawPe)) {
            periodEnd = rawPe;
          }
          scope = String(parsed.scope || "").trim().toLowerCase();
        }
      } catch {
        periodEnd = "";
        scope = "";
      }
      const isSingleQuarter = scope === "quarter" && !entry.name.toUpperCase().includes("_TTM");
      const stat = fs.statSync(factsPath);
      paired.push({
        evDir,
        isSingleQuarter: isSingleQuarter ? 1 : 0,
        periodEnd,
        mtimeMs: stat.mtimeMs,
        name: entry.name,
      });
    }
    if (paired.length === 0) return false;
    paired.sort(
      (a, b) =>
        b.isSingleQuarter - a.isSingleQuarter ||
        b.periodEnd.localeCompare(a.periodEnd) ||
        b.mtimeMs - a.mtimeMs ||
        b.name.localeCompare(a.name),
    );
    return !fs.existsSync(path.join(paired[0].evDir, "fact-check.json"));
  } catch {
    return false;
  }
}

function createSchedulerManager({
  app,
  projectRoot,
  runtime,
  settingsStore,
  screenerManager = null,
  appendLog = () => {},
  sendEvent = () => {},
  runnerFactory = null,
  spawnImpl = spawn,
  nowFn = () => new Date(),
  pollIntervalMs = 30_000,
}) {
  const userDataDir = app.getPath("userData");
  const settingsPath = path.join(userDataDir, "scheduler-settings.json");
  const runsDir = path.join(userDataDir, "scheduler");
  const logStore = createSchedulerLogStore({ runsDir, maxLogFiles: 30 });

  let agyRunner = null;
  let codexRunner = null;
  let timer = null;
  let lastTriggeredSlot = null;
  const lastPipelineSlots = new Map();
  let activeRunPromise = null;
  const activeDetectorChildren = new Set();
  const activeRunnerCancels = new Set();
  const activeRunTasks = new Map();
  let abortRequested = false;
  let currentRunState = null;
  let runSeq = 0;

  function ensureRunners() {
    if (!agyRunner || !codexRunner) {
      if (typeof runnerFactory === "function") {
        const created = runnerFactory({ projectRoot, appendLog });
        agyRunner ||= created.agyRunner || null;
        codexRunner ||= created.codexRunner || null;
      }
      agyRunner ||= new AgyRunner({ projectRoot, log: appendLog });
      codexRunner ||= new CodexRunner({ projectRoot, log: appendLog });
    }
    return { agyRunner, codexRunner };
  }

  function getSettings() {
    try {
      if (!fs.existsSync(settingsPath)) return normalizeSchedulerSettings({}, DEFAULT_SCHEDULER_SETTINGS);
      const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      return normalizeSchedulerSettings(parsed, DEFAULT_SCHEDULER_SETTINGS);
    } catch (error) {
      appendLog(`[scheduler] Failed to read settings: ${error.message}`);
      return normalizeSchedulerSettings({}, DEFAULT_SCHEDULER_SETTINGS);
    }
  }

  function saveSettings(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TypeError("Scheduler settings payload must be an object.");
    }
    const next = normalizeSchedulerSettings(payload, getSettings());
    atomicWritePrivateJson(settingsPath, next);
    appendLog(
      `[scheduler] Settings updated (enabled=${next.enabled}, schedule=${next.scheduleType}@${next.timeLocal}, cli=${next.cli})`,
    );
    return next;
  }

  function emit(payload) {
    try {
      sendEvent({ ...payload, timestamp: new Date().toISOString() });
    } catch {
      // Renderer may be closed during shutdown.
    }
  }

  function recordRunLog(
    runId,
    { level = "info", pipeline = null, symbol = null, message = "", detail = null } = {},
  ) {
    if (!runId) return null;
    let entry;
    try {
      entry = logStore.recordEntry(runId, {
        timestamp: nowFn().toISOString(),
        level,
        pipeline,
        symbol,
        message,
        detail,
      });
    } catch (err) {
      appendLog(`[scheduler] Failed to persist log entry: ${err.message}`);
      entry = {
        id: `${runId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        runId,
        timestamp: nowFn().toISOString(),
        level,
        pipeline: pipeline || null,
        symbol: symbol || null,
        message: String(message || ""),
        detail: detail == null || detail === "" ? null : String(detail),
      };
    }
    appendLog(
      `[scheduler][${runId}][${level}]${pipeline ? `[${pipeline}]` : ""}${symbol ? `[${symbol}]` : ""} ${entry.message}`,
    );
    emit({ type: "log", entry });
    return entry;
  }

  async function runScreenerRefreshIfEnabled({ dryRun, settings, record, runId }) {
    if (dryRun || abortRequested || !settings.autoRefreshScreener || !screenerManager) {
      return;
    }
    currentRunState = { ...currentRunState, phase: "refreshing_screener" };
    emit({ type: "status", state: currentRunState });
    recordRunLog(runId, { level: "info", message: "正在刷新 Screener 榜单..." });
    const refRes = await screenerManager.refresh({ symbols: null });
    record.screenerRefreshed = Boolean(refRes?.ok);
    recordRunLog(runId, {
      level: record.screenerRefreshed ? "success" : "warn",
      message: record.screenerRefreshed ? "Screener 榜单刷新完成" : "Screener 榜单刷新未完成",
    });
  }

  function finishRunCleanup({ record, runId }) {
    record.finishedAt = nowFn().toISOString();
    try {
      logStore.appendRunRecord(record);
    } catch (err) {
      appendLog(`[scheduler] Failed to append run log: ${err.message}`);
    } finally {
      logStore.clearRun(runId);
      activeDetectorChildren.clear();
      activeRunnerCancels.clear();
      activeRunTasks.clear();
      activeRunPromise = null;
      currentRunState = null;
      logStore.pruneOldLogs();
      emit({ type: "finished", record });
    }
  }

  async function runSinglePipelineTask({
    pipeline,
    item,
    settings,
    dataDir,
    runId,
    record,
    multiPipeline = false,
    trackCascadedOnly = false,
    upstreamSucceededSymbols = null,
    getBundlePath = null,
    onStepStatus = null,
  }) {
    if (abortRequested) return;
    if (typeof onStepStatus === "function") {
      onStepStatus(item.symbol, pipeline, "running", "status");
    }
    let bundlePath = null;
    if (typeof getBundlePath === "function") {
      try {
        bundlePath = await getBundlePath(item.symbol);
      } catch (err) {
        if (err?.cancelled || abortRequested) {
          abortRequested = true;
          if (typeof onStepStatus === "function") {
            onStepStatus(item.symbol, pipeline, "cancelled", "status");
          }
          return;
        }
        bundlePath = null;
      }
    }
    if (abortRequested) {
      if (typeof onStepStatus === "function") {
        onStepStatus(item.symbol, pipeline, "cancelled", "status");
      }
      return;
    }

    const taskKey = `${pipeline}:${item.symbol}`;
    activeRunTasks.set(taskKey, item.symbol);
    currentRunState = {
      ...currentRunState,
      ...(multiPipeline ? { phase: `running_${pipeline}` } : {}),
      currentSymbol: Array.from(new Set(activeRunTasks.values())).join(", "),
    };
    emit({
      type: "symbol_started",
      state: currentRunState,
      symbol: item.symbol,
      ...(multiPipeline || trackCascadedOnly ? { pipeline } : {}),
    });
    recordRunLog(runId, {
      level: "info",
      pipeline,
      symbol: item.symbol,
      message: trackCascadedOnly ? `级联生成逻辑推演草稿: ${item.symbol}` : `开始执行 ${item.symbol}`,
      detail: item.reason ? `原因: ${item.reason}` : null,
    });
    try {
      await executePipelineItem({
        pipeline,
        symbol: item.symbol,
        item,
        settings,
        dataDir,
        runId,
        bundlePath,
      });
      if (pipeline === "earnings_watch" && !abortRequested) {
        await reconcileEarningsFactCheck(item.symbol, runId);
      }
      if (multiPipeline) {
        record.pipelineResults[pipeline].completed.push(item.symbol);
        if (!record.completedSymbols.includes(item.symbol)) {
          record.completedSymbols.push(item.symbol);
        }
        if (pipeline === "thesis_deduction") {
          record.cascadedDraftSymbols.push(item.symbol);
        } else {
          upstreamSucceededSymbols?.add(item.symbol);
        }
        if (typeof onStepStatus === "function") {
          onStepStatus(item.symbol, pipeline, "completed");
        }
        emit({ type: "symbol_finished", state: currentRunState, symbol: item.symbol, pipeline });
      } else if (trackCascadedOnly) {
        record.cascadedDraftSymbols.push(item.symbol);
        if (typeof onStepStatus === "function") {
          onStepStatus(item.symbol, pipeline, "completed");
        }
        emit({ type: "symbol_finished", state: currentRunState, symbol: item.symbol, pipeline });
      } else {
        record.completedSymbols.push(item.symbol);
        if (typeof onStepStatus === "function") {
          onStepStatus(item.symbol, pipeline, "completed");
        }
        emit({ type: "symbol_finished", state: currentRunState, symbol: item.symbol, pipeline });
      }
      recordRunLog(runId, {
        level: "success",
        pipeline,
        symbol: item.symbol,
        message: trackCascadedOnly ? `完成级联草稿 ${item.symbol}` : `完成 ${item.symbol}`,
      });
    } catch (err) {
      if (err?.cancelled || abortRequested) {
        abortRequested = true;
        if (typeof onStepStatus === "function") {
          onStepStatus(item.symbol, pipeline, "cancelled", "status");
        }
        return;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      if (multiPipeline) {
        record.pipelineResults[pipeline].failed.push({ symbol: item.symbol, error: errMsg });
        record.failedSymbols.push({ symbol: item.symbol, pipeline, error: errMsg });
      } else {
        record.failedSymbols.push(
          trackCascadedOnly
            ? { symbol: item.symbol, pipeline, error: errMsg }
            : { symbol: item.symbol, error: errMsg },
        );
      }
      if (typeof onStepStatus === "function") {
        onStepStatus(item.symbol, pipeline, "failed", "status");
      }
      recordRunLog(runId, {
        level: "error",
        pipeline,
        symbol: item.symbol,
        message: `${trackCascadedOnly ? "级联草稿失败" : "执行失败"} ${item.symbol}: ${errMsg}`,
      });
    } finally {
      activeRunTasks.delete(taskKey);
      if (currentRunState) {
        currentRunState = {
          ...currentRunState,
          ...(trackCascadedOnly ? {} : { processedCount: currentRunState.processedCount + 1 }),
          currentSymbol:
            activeRunTasks.size > 0
              ? Array.from(new Set(activeRunTasks.values())).join(", ")
              : null,
        };
      }
    }
  }

  async function spawnDetector(moduleName, extraArgs = [], symbols = null) {
    const python = resolveProjectPythonPath(runtime, projectRoot);
    if (!fs.existsSync(python)) {
      throw new Error(`Python runtime not found at ${python}.`);
    }
    const dataDir = runtime.dataDir();
    const args = ["-m", moduleName, "--data-dir", dataDir, ...extraArgs];
    if (Array.isArray(symbols) && symbols.length > 0) {
      const cleaned = symbols
        .map((s) => String(s || "").trim().toUpperCase())
        .filter((s) => /^[A-Z0-9.-]{1,12}$/.test(s));
      if (cleaned.length > 0) args.push("--symbols", cleaned.join(","));
    }

    const omdoEnv = (await settingsStore?.omdoCredentialEnvironment?.()) || {};
    if (abortRequested) {
      throw Object.assign(new Error("Scheduler detection stopped."), { cancelled: true });
    }
    const childEnv = {
      ...credentialSafeEnvironment(process.env),
      ...omdoEnv,
      INVERSION_DATA_DIR: dataDir,
      INVERSION_PROJECT_ROOT: projectRoot,
      PYTHONIOENCODING: "utf-8",
    };

    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      const child = spawnImpl(python, args, {
        cwd: projectRoot,
        env: childEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      activeDetectorChildren.add(child);

      let detectorKillTimer = null;
      const timerId = setTimeout(() => {
        try {
          child.kill("SIGTERM");
          detectorKillTimer = setTimeout(() => {
            detectorKillTimer = null;
            if (child.exitCode === null && child.signalCode === null) {
              try {
                child.kill("SIGKILL");
              } catch {
                // Ignore concurrent exit.
              }
            }
          }, 1500);
          detectorKillTimer.unref?.();
        } catch {
          // Ignore exit race.
        }
        reject(new Error(`Detector (${moduleName}) timed out after 90s.`));
      }, 90_000);
      timerId.unref?.();

      child.stdout?.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        clearTimeout(timerId);
        if (detectorKillTimer) clearTimeout(detectorKillTimer);
        activeDetectorChildren.delete(child);
        reject(err);
      });
      child.on("close", (code, signal) => {
        clearTimeout(timerId);
        if (detectorKillTimer) clearTimeout(detectorKillTimer);
        activeDetectorChildren.delete(child);
        if (signal === "SIGTERM" || signal === "SIGKILL" || abortRequested) {
          reject(Object.assign(new Error("Scheduler detection stopped."), { cancelled: true }));
          return;
        }
        if (code !== 0) {
          reject(new Error(stderr.trim() || `Detector (${moduleName}) exited with code ${code}.`));
          return;
        }
        try {
          const lastLine = stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) || "{}";
          resolve(JSON.parse(lastLine));
        } catch (err) {
          reject(new Error(`Invalid detector output: ${err.message}`));
        }
      });
    });
  }

  async function prepareResearchBundle(symbol, runId, { refreshLocalOnly = false } = {}) {
    try {
      const extraArgs = refreshLocalOnly ? [symbol, "--refresh-local-only"] : [symbol];
      const res = await spawnDetector("src.automation.research_bundle", extraArgs, null);
      if (res?.status === "OK" && typeof res.bundle_path === "string" && res.bundle_path.length > 0) {
        recordRunLog(runId, {
          level: "info",
          symbol,
          message: res.refreshed_local_only
            ? `已极速刷新本地数据包哈希 ${symbol}`
            : `已预生成结构化数据包 ${symbol}`,
          detail: `OMDO=${res.omdo_status || "OK"} Stage0=${res.stage0_status || "OK"}`,
        });
        return res.bundle_path;
      }
      return null;
    } catch (err) {
      if (err?.cancelled || abortRequested) {
        throw err;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      recordRunLog(runId, {
        level: "warn",
        symbol,
        message: `预拉取数据包失败，降级为按需查询: ${errMsg}`,
      });
      return null;
    }
  }

  async function reconcileEarningsFactCheck(symbol, runId) {
    try {
      const res = await spawnDetector(
        "data.earnings_fact_check",
        ["--latest-symbol", symbol, "--write"],
        null,
      );
      if (res?.status === "passed") {
        recordRunLog(runId, {
          level: "success",
          pipeline: "earnings_watch",
          symbol,
          message: `SEC 自动对账通过 ${symbol}`,
          detail: `${res.fiscal_period || ""} · ${res.checked || 0} 项核验通过`,
        });
      } else if (res?.status === "failed") {
        recordRunLog(runId, {
          level: "warn",
          pipeline: "earnings_watch",
          symbol,
          message: `SEC 自动对账发现差异 ${symbol}（已写入复核记录）`,
          detail: `不匹配 ${res.mismatched || 0} 项`,
        });
      } else if (res?.status === "not_checked") {
        recordRunLog(runId, {
          level: "warn",
          pipeline: "earnings_watch",
          symbol,
          message: `SEC 对账暂未全部完成 ${symbol} (not_checked=${res.not_checked || 0})`,
        });
      } else if (res?.status === "missing_evidence" || res?.status === "missing_report") {
        recordRunLog(runId, {
          level: "warn",
          pipeline: "earnings_watch",
          symbol,
          message:
            res.status === "missing_evidence"
              ? `SEC 自动对账跳过 ${symbol}：未找到 financial-facts.json`
              : `SEC 自动对账跳过 ${symbol}：未找到匹配财报报告 (${res.evidence_dir || ""})`,
        });
      }
    } catch (err) {
      if (err?.cancelled || abortRequested) {
        throw err;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      recordRunLog(runId, {
        level: "warn",
        pipeline: "earnings_watch",
        symbol,
        message: `SEC 自动对账跳过 (${symbol}): ${errMsg}`,
      });
    }
  }

  async function runRunnerPrompt({ cli, model, effort, prompt, subRunId, dataDir, onToolCall }) {
    const { agyRunner: agy, codexRunner: codex } = ensureRunners();
    const forwardToolCall = (evt) => {
      try {
        onToolCall?.(evt);
      } catch {
        // Logging failures must not break agent execution.
      }
    };
    const cancelFn = cli === "codex" ? () => codex.abortRun(subRunId) : () => agy.abortRun(subRunId);
    activeRunnerCancels.add(cancelFn);
    try {
      if (cli === "codex") {
        await new Promise((resolve, reject) => {
          Promise.resolve(
            codex.runPrompt({
              runId: subRunId,
              prompt,
              model: model || undefined,
              effort: effort || undefined,
              dataDir,
              onToken: () => {},
              onThinking: () => {},
              onToolCall: forwardToolCall,
              onToolResult: () => {},
              onComplete: resolve,
              onError: reject,
            }),
          ).catch(reject);
        });
      } else {
        await agy.runPrompt({
          runId: subRunId,
          prompt,
          model: resolveAgyModel(model),
          effort: normalizeEffort(effort),
          addDirs: dataDir && dataDir !== projectRoot ? [dataDir] : [],
          onToolCall: forwardToolCall,
        });
      }
    } finally {
      activeRunnerCancels.delete(cancelFn);
    }
  }

  async function executePipelineItem({
    pipeline,
    symbol,
    item,
    settings,
    dataDir,
    runId,
    bundlePath = null,
  }) {
    const pipeCfg = settings.pipelines?.[pipeline] || {};
    const cli =
      pipeline === "narrative_pulse"
        ? "agy"
        : pipeCfg.cli === "codex" || settings.cli === "codex"
          ? pipeCfg.cli || settings.cli
          : "agy";
    const model =
      pipeline === "narrative_pulse"
        ? pipeCfg.model || "gemini-4-hydrogen"
        : pipeCfg.model || settings.model;
    const effort = pipeCfg.effort || settings.effort;
    const subRunId = `${runId}_${pipeline}_${symbol}`;
    const prompt = buildPipelinePrompt({ pipeline, symbol, item, pipeCfg, dataDir, bundlePath });

    await runRunnerPrompt({
      cli,
      model,
      effort,
      prompt,
      subRunId,
      dataDir,
      onToolCall: (evt) => recordRunLog(runId, buildToolCallLogPayload({ pipeline, symbol, evt })),
    });
  }

  async function executeManagedRun({
    dryRun = false,
    symbols = null,
    pipelines = null,
    scope = null,
    smartSkip = true,
    maxConcurrency = null,
    trigger = "manual",
    settings,
    runId,
    startedAt,
  }) {
    const concurrency = normalizeMaxConcurrency(maxConcurrency, settings?.maxConcurrency);
    const multiPipeline = Array.isArray(pipelines) && pipelines.length > 0;
    const orderedPipelines = multiPipeline ? PIPELINE_ORDER.filter((p) => pipelines.includes(p)) : null;
    let effectivePipelines = multiPipeline ? [...orderedPipelines] : ["earnings_watch"];
    const symbolPipelineStates = cloneSymbolPipelineStates(currentRunState?.symbolPipelineStates);
    const record = createInitialRunRecord({
      runId,
      trigger,
      dryRun,
      smartSkip,
      scope,
      pipelines: orderedPipelines,
      startedAt,
    });
    const emitLog = (entry) => recordRunLog(runId, entry);
    const syncStepStates = (emitType = null, extra = {}) => {
      const snapshot = cloneSymbolPipelineStates(symbolPipelineStates);
      record.symbolPipelineStates = snapshot;
      if (currentRunState) {
        currentRunState = {
          ...currentRunState,
          pipelines: effectivePipelines,
          symbolPipelineStates: snapshot,
        };
      }
      if (emitType) {
        emit({ type: emitType, state: currentRunState, ...extra });
      }
    };
    const setStepStatus = (sym, pipe, stepStatus, emitType = null) => {
      if (!sym || !pipe) return;
      if (!symbolPipelineStates[sym]) symbolPipelineStates[sym] = {};
      symbolPipelineStates[sym][pipe] = stepStatus;
      syncStepStates(emitType, emitType ? { symbol: sym, pipeline: pipe } : {});
    };
    const markUnfinishedCancelled = () => {
      markUnfinishedStatesCancelled(symbolPipelineStates);
      syncStepStates();
    };

    try {
      recordRunLog(runId, {
        level: "info",
        pipeline: multiPipeline ? null : "earnings_watch",
        message: multiPipeline
          ? `正在检测待更新标的（轨道：${orderedPipelines.join(", ")}）...`
          : "正在检测财报增量...",
      });
      const detection = await spawnDetector(
        multiPipeline ? "src.automation.pipeline_detector" : "src.automation.earnings_detector",
        multiPipeline ? ["--pipelines", orderedPipelines.join(",")] : [],
        symbols,
      );
      record.totalStarred = Array.isArray(detection.symbols) ? detection.symbols.length : 0;
      record.detectorErrors = Array.isArray(detection.errors)
        ? detection.errors.map((e) => ({
            symbol: e.symbol,
            ...(e.pipeline ? { pipeline: e.pipeline } : {}),
            status: e.provider_status,
            error: e.error,
          }))
        : [];
      logDetectorErrors(record.detectorErrors, {
        defaultPipeline: multiPipeline ? null : "earnings_watch",
        emitLog,
      });

      let totalTargetCount = 0;
      const targetPerPipeline = {};
      if (multiPipeline) {
        const pipesMap = detection.pipelines || {};
        for (const pipe of orderedPipelines) {
          const target = selectCandidatesWithSmartSkip({
            dueItems: pipesMap[pipe]?.due,
            upToDateItems: pipesMap[pipe]?.up_to_date,
            skippedItems: pipesMap[pipe]?.skipped,
            smartSkip: Boolean(smartSkip),
            maxSymbolsPerRun: settings.maxSymbolsPerRun,
            record,
            pipeline: pipe,
            onLog: emitLog,
          });
          targetPerPipeline[pipe] = target;
          totalTargetCount += target.length;
        }
      } else {
        targetPerPipeline.earnings_watch = selectCandidatesWithSmartSkip({
          dueItems: detection.due,
          upToDateItems: detection.up_to_date,
          skippedItems: detection.skipped,
          smartSkip: Boolean(smartSkip),
          maxSymbolsPerRun: settings.maxSymbolsPerRun,
          record,
          pipeline: "earnings_watch",
          onLog: emitLog,
        });
        totalTargetCount = targetPerPipeline.earnings_watch.length;
      }

      logDetectionSummary(record, totalTargetCount, {
        defaultPipeline: multiPipeline ? null : "earnings_watch",
        emitLog,
      });

      applyDetectionToSymbolPipelineStates({
        symbolPipelineStates,
        detection,
        targetPerPipeline,
        effectivePipelines,
        multiPipeline,
        smartSkip: Boolean(smartSkip),
      });
      syncStepStates();

      if (abortRequested) {
        throw Object.assign(new Error("Scheduler detection stopped."), { cancelled: true });
      }

      currentRunState = {
        ...currentRunState,
        phase: dryRun ? "done" : "running_agents",
        totalDue: totalTargetCount,
      };
      emit({ type: "detected", state: currentRunState, detection });

      if (!dryRun && smartSkip && !abortRequested) {
        const dataDir = runtime.dataDir();
        const skippedEarningsItems = multiPipeline
          ? orderedPipelines.includes("earnings_watch")
            ? detection.pipelines?.earnings_watch?.up_to_date || []
            : []
          : detection.up_to_date || [];
        const skippedSyms = Array.from(
          new Set(
            skippedEarningsItems
              .map((u) => String(u?.symbol || "").trim().toUpperCase())
              .filter(Boolean),
          ),
        );
        const backfillSyms = skippedSyms.filter((sym) => symbolNeedsFactCheckBackfill(dataDir, sym));
        if (backfillSyms.length > 0) {
          await runWithConcurrency(
            backfillSyms,
            concurrency,
            async (sym) => {
              if (abortRequested) return;
              recordRunLog(runId, {
                level: "info",
                pipeline: "earnings_watch",
                symbol: sym,
                message: `检测到 ${sym} 已有财报但缺少 SEC 对账记录，自动补跑对账`,
              });
              await reconcileEarningsFactCheck(sym, runId);
            },
            () => abortRequested,
          );
        }
      }

      if (!dryRun && totalTargetCount > 0) {
        const dataDir = runtime.dataDir();
        const cascadeEnabled =
          settings.pipelines?.thesis_deduction?.enabled &&
          settings.pipelines?.thesis_deduction?.triggerMode === "cascade_draft";
        const bundlePromiseCache = new Map();
        const localRefreshPending = new Set();
        const getBundleForSymbol = (sym) => {
          if (!bundlePromiseCache.has(sym)) {
            const refreshLocalOnly = localRefreshPending.delete(sym);
            bundlePromiseCache.set(sym, prepareResearchBundle(sym, runId, { refreshLocalOnly }));
          }
          return bundlePromiseCache.get(sym);
        };

        if (multiPipeline) {
          const upstreamSucceededSymbols = new Set();
          const initialUpstreamHashes = new Map();
          const upstreamTasks = [];
          for (const pipe of orderedPipelines.filter((p) => p !== "thesis_deduction")) {
            record.pipelineResults[pipe] = { completed: [], failed: [] };
            for (const item of targetPerPipeline[pipe] || []) {
              if (!initialUpstreamHashes.has(item.symbol)) {
                initialUpstreamHashes.set(item.symbol, snapshotUpstreamHashes(dataDir, item.symbol));
              }
              upstreamTasks.push({ pipe, item });
            }
          }
          if (upstreamTasks.length > 0 && !abortRequested) {
            await runWithConcurrency(
              upstreamTasks,
              concurrency,
              ({ pipe, item }) =>
                runSinglePipelineTask({
                  pipeline: pipe,
                  item,
                  settings,
                  dataDir,
                  runId,
                  record,
                  multiPipeline: true,
                  upstreamSucceededSymbols,
                  getBundlePath: getBundleForSymbol,
                  onStepStatus: setStepStatus,
                }),
              () => abortRequested,
            );
          }

          const newlyUpdatedForCascade = new Set();
          for (const sym of upstreamSucceededSymbols) {
            const beforeHash = initialUpstreamHashes.get(sym);
            const afterHash = snapshotUpstreamHashes(dataDir, sym);
            if (afterHash !== "EMPTY" && afterHash !== beforeHash) {
              newlyUpdatedForCascade.add(sym);
            } else {
              recordRunLog(runId, {
                level: "skip",
                symbol: sym,
                message: `上游产物哈希未变化，跳过级联逻辑推演: ${sym}`,
              });
            }
          }

          if (orderedPipelines.includes("thesis_deduction") && !abortRequested) {
            for (const sym of upstreamSucceededSymbols) {
              bundlePromiseCache.delete(sym);
              localRefreshPending.add(sym);
            }
            const items = [...(targetPerPipeline.thesis_deduction || [])];
            if (cascadeEnabled && newlyUpdatedForCascade.size > 0) {
              const existingSyms = new Set(items.map((i) => i.symbol));
              let added = 0;
              for (const sym of newlyUpdatedForCascade) {
                if (!existingSyms.has(sym)) {
                  items.push({ symbol: sym, reason: "CASCADED_FROM_UPSTREAM_PIPELINE", target_period: "LATEST" });
                  setStepStatus(sym, "thesis_deduction", "queued");
                  added += 1;
                  recordRunLog(runId, {
                    level: "info",
                    pipeline: "thesis_deduction",
                    symbol: sym,
                    message: `上游产物已更新，级联加入逻辑推演草稿队列: ${sym}`,
                  });
                }
              }
              if (added > 0 && currentRunState) {
                currentRunState = { ...currentRunState, totalDue: currentRunState.totalDue + added };
              }
            }
            for (const sym of upstreamSucceededSymbols) {
              if (!newlyUpdatedForCascade.has(sym)) {
                const curStep = symbolPipelineStates[sym]?.thesis_deduction;
                if (
                  curStep !== "queued" &&
                  curStep !== "running" &&
                  curStep !== "completed" &&
                  curStep !== "deferred"
                ) {
                  setStepStatus(sym, "thesis_deduction", "skipped");
                }
              }
            }
            syncStepStates("status");
            record.pipelineResults.thesis_deduction = { completed: [], failed: [] };
            if (items.length > 0) {
              await runWithConcurrency(
                items,
                concurrency,
                (item) =>
                  runSinglePipelineTask({
                    pipeline: "thesis_deduction",
                    item,
                    settings,
                    dataDir,
                    runId,
                    record,
                    multiPipeline: true,
                    getBundlePath: getBundleForSymbol,
                    onStepStatus: setStepStatus,
                  }),
                () => abortRequested,
              );
            }
          }
        } else {
          const legacyItems = targetPerPipeline.earnings_watch || [];
          if (legacyItems.length > 0 && !abortRequested) {
            await runWithConcurrency(
              legacyItems,
              concurrency,
              (item) =>
                runSinglePipelineTask({
                  pipeline: "earnings_watch",
                  item,
                  settings,
                  dataDir,
                  runId,
                  record,
                  multiPipeline: false,
                  getBundlePath: getBundleForSymbol,
                  onStepStatus: setStepStatus,
                }),
              () => abortRequested,
            );
          }
          if (trigger === "schedule" && !abortRequested && cascadeEnabled && record.completedSymbols.length > 0) {
            if (!effectivePipelines.includes("thesis_deduction")) {
              effectivePipelines = [...effectivePipelines, "thesis_deduction"];
            }
            record.pipelines = [...effectivePipelines];
            const cascadeSymbols = Array.from(new Set(record.completedSymbols));
            for (const sym of cascadeSymbols) {
              bundlePromiseCache.delete(sym);
              localRefreshPending.add(sym);
              setStepStatus(sym, "thesis_deduction", "queued");
            }
            syncStepStates("status");
            await runWithConcurrency(
              cascadeSymbols,
              concurrency,
              (sym) =>
                runSinglePipelineTask({
                  pipeline: "thesis_deduction",
                  item: { symbol: sym, reason: "CASCADED_FROM_SCHEDULED_EARNINGS", target_period: "LATEST" },
                  settings,
                  dataDir,
                  runId,
                  record,
                  multiPipeline: false,
                  trackCascadedOnly: true,
                  getBundlePath: getBundleForSymbol,
                  onStepStatus: setStepStatus,
                }),
              () => abortRequested,
            );
          }
        }
      }

      if (abortRequested) {
        markUnfinishedCancelled();
      } else {
        syncStepStates();
      }
      await runScreenerRefreshIfEnabled({ dryRun, settings, record, runId });
      finalizeRecordStatus({ record, abortRequested, emitLog });
    } catch (err) {
      if (err?.cancelled || abortRequested) {
        markUnfinishedCancelled();
      } else {
        syncStepStates();
      }
      handleRunError({ err, record, abortRequested, emitLog });
    } finally {
      finishRunCleanup({ record, runId });
    }
    return { ok: record.status !== "error", record };
  }

  async function runNow({
    dryRun = false,
    symbols = null,
    pipelines = null,
    scope = null,
    smartSkip = true,
    maxConcurrency = null,
    trigger = "manual",
  } = {}) {
    if (activeRunPromise) {
      return { ok: false, inFlight: true, error: "A scheduled earnings run is already active." };
    }

    let validPipelines = null;
    if (Array.isArray(pipelines) && pipelines.length > 0) {
      validPipelines = PIPELINE_ORDER.filter((p) => pipelines.includes(p));
      if (validPipelines.length === 0) {
        return { ok: false, error: "No valid research pipelines specified." };
      }
    }

    const effectiveSmartSkip = smartSkip !== false;
    const settings = getSettings();
    const effectiveConcurrency = normalizeMaxConcurrency(maxConcurrency, settings.maxConcurrency);
    const effectiveScope = scope
      ? normalizeSchedulerScope(scope, DEFAULT_SCHEDULER_SCOPE)
      : normalizeSchedulerScope(settings.scope, DEFAULT_SCHEDULER_SCOPE);
    let resolvedSymbols = null;
    let scopeMeta = { ...effectiveScope, label: formatScopeLabel(effectiveScope) };

    if (Array.isArray(symbols)) {
      resolvedSymbols = sanitizeSymbolList(symbols);
      if (resolvedSymbols.length === 0) {
        return { ok: false, error: "所选范围内没有可执行标的。" };
      }
    } else {
      const resolved = resolveScopeSymbols(runtime.dataDir(), effectiveScope);
      scopeMeta = resolved.scope;
      if (Array.isArray(resolved.symbols) && resolved.symbols.length === 0) {
        return { ok: false, error: resolved.emptyReason || "所选范围内没有可执行标的。" };
      }
      resolvedSymbols = resolved.symbols;
    }

    abortRequested = false;
    const runId = `sched_${Date.now()}_${++runSeq}`;
    const startedAt = nowFn().toISOString();
    const initialPipelines = validPipelines ? [...validPipelines] : ["earnings_watch"];
    const initialStates = buildInitialSymbolPipelineStates(resolvedSymbols, initialPipelines);
    logStore.startRun(runId);
    currentRunState = {
      runId,
      trigger,
      dryRun: Boolean(dryRun),
      smartSkip: effectiveSmartSkip,
      scope: scopeMeta,
      pipelines: initialPipelines,
      symbolPipelineStates: initialStates,
      startedAt,
      phase: "detecting",
      currentSymbol: null,
      processedCount: 0,
      totalDue: 0,
    };
    emit({ type: "status", state: currentRunState });
    recordRunLog(runId, {
      level: "info",
      message: `启动${dryRun ? "检测试跑" : "流水线任务"}（${trigger === "schedule" ? "定时触发" : "手动触发"} · 范围：${scopeMeta.label || "默认"} · 并发：${effectiveConcurrency} · ${effectiveSmartSkip ? "开启智能跳过" : "关闭智能跳过/强制重跑"}）`,
    });

    activeRunPromise = executeManagedRun({
      dryRun,
      symbols: resolvedSymbols,
      pipelines: validPipelines,
      scope: scopeMeta,
      smartSkip: effectiveSmartSkip,
      maxConcurrency: effectiveConcurrency,
      trigger,
      settings,
      runId,
      startedAt,
    });
    return activeRunPromise;
  }

  function stopRun() {
    if (!activeRunPromise) return false;
    abortRequested = true;
    if (currentRunState) {
      currentRunState = { ...currentRunState, phase: "cancelling" };
      emit({ type: "status", state: currentRunState });
    }
    for (const childToStop of Array.from(activeDetectorChildren)) {
      try {
        childToStop.kill("SIGTERM");
        const forceTimer = setTimeout(() => {
          if (childToStop.exitCode === null && childToStop.signalCode === null) {
            try {
              childToStop.kill("SIGKILL");
            } catch {
              // Ignore concurrent exit.
            }
          }
        }, 1500);
        forceTimer.unref?.();
      } catch {
        // Ignore concurrent exit.
      }
    }
    for (const cancelFn of Array.from(activeRunnerCancels)) {
      try {
        cancelFn();
      } catch {
        // Ignore abort errors.
      }
    }
    screenerManager?.stop?.();
    return true;
  }

  function getStatus() {
    return {
      settings: getSettings(),
      running: Boolean(activeRunPromise),
      activeRun: currentRunState,
      recentRuns: logStore.readRecentRuns(15),
    };
  }

  function getLogs({ runId = null, limit = 500 } = {}) {
    return logStore.getLogs({ runId, activeRunId: currentRunState?.runId || null, limit });
  }

  function checkDueAndTrigger() {
    if (activeRunPromise) return;
    const settings = getSettings();
    const now = nowFn();
    const slotKey = formatLocalSlot(now).slotKey;

    const topLevelDue = shouldTriggerAt(settings, now, lastTriggeredSlot);
    const duePipelines = [];

    if (topLevelDue) {
      lastTriggeredSlot = slotKey;
      duePipelines.push("earnings_watch");
    }

    for (const pipe of ["earnings_watch", "analyst_benchmark", "narrative_pulse"]) {
      const cfg = settings.pipelines?.[pipe];
      if (!cfg) continue;
      if (pipe === "earnings_watch" && settings.enabled) continue;
      if (shouldTriggerAt(cfg, now, lastPipelineSlots.get(pipe) || null)) {
        lastPipelineSlots.set(pipe, slotKey);
        if (!duePipelines.includes(pipe)) duePipelines.push(pipe);
      }
    }

    if (duePipelines.length > 0) {
      if (
        duePipelines.includes("earnings_watch") &&
        settings.pipelines?.thesis_deduction?.enabled &&
        settings.pipelines?.thesis_deduction?.triggerMode === "cascade_draft"
      ) {
        duePipelines.push("thesis_deduction");
      }
      const handleScheduledPromise = (promise, contextLabel) => {
        Promise.resolve(promise)
          .then((res) => {
            if (res && res.ok === false) {
              appendLog(`[scheduler] ${contextLabel} failed: ${res.error || "Unknown error"}`);
            }
          })
          .catch((err) => {
            appendLog(
              `[scheduler] ${contextLabel} rejected: ${err instanceof Error ? err.message : String(err)}`,
            );
          });
      };
      if (topLevelDue && duePipelines.length === 1 && duePipelines[0] === "earnings_watch") {
        appendLog(`[scheduler] Scheduled slot ${slotKey} triggered.`);
        handleScheduledPromise(runNow({ dryRun: false, trigger: "schedule" }), `Scheduled slot ${slotKey}`);
      } else {
        appendLog(`[scheduler] Pipeline slot ${slotKey} triggered: ${duePipelines.join(", ")}`);
        handleScheduledPromise(
          runNow({ dryRun: false, pipelines: duePipelines, trigger: "schedule" }),
          `Pipeline slot ${slotKey}`,
        );
      }
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(checkDueAndTrigger, pollIntervalMs);
    timer.unref?.();
  }

  function cleanup() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    stopRun();
    agyRunner?.cleanup?.();
    codexRunner?.cleanup?.();
  }

  return {
    getSettings,
    saveSettings,
    getStatus,
    getLogs,
    runNow,
    stopRun,
    checkDueAndTrigger,
    start,
    cleanup,
  };
}

module.exports = {
  DEFAULT_PIPELINE_SETTINGS,
  DEFAULT_SCHEDULER_SCOPE,
  DEFAULT_SCHEDULER_SETTINGS,
  PIPELINE_ORDER,
  buildAnalystBenchmarkPrompt,
  buildEarningsAutomationPrompt,
  buildNarrativePulsePrompt,
  buildPipelinePrompt,
  buildThesisDeductionDraftPrompt,
  createSchedulerManager,
  formatLocalSlot,
  normalizeSchedulerScope,
  normalizeSchedulerSettings,
  resolveScopeSymbols,
  shouldTriggerAt,
};
