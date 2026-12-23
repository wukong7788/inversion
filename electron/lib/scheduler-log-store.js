const fs = require("node:fs");
const path = require("node:path");

/**
 * Validates that a scheduler run ID is safe to use as a filename inside the logs directory.
 * Rejects path separators, relative segments, and non-ASCII/unexpected punctuation.
 */
function isValidRunId(runId) {
  if (typeof runId !== "string") {
    return false;
  }
  const trimmed = runId.trim();
  if (!trimmed || trimmed !== runId || trimmed.includes("..")) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(trimmed);
}

function atomicWritePrivateJson(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tmpPath, filePath);
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod failures on restricted filesystems.
    }
  }
}

function logDetectorErrors(detectorErrors, { defaultPipeline = null, emitLog }) {
  for (const detErr of detectorErrors) {
    emitLog({
      level: "warn",
      pipeline: detErr.pipeline || defaultPipeline,
      symbol: detErr.symbol || null,
      message: `检测告警 ${detErr.symbol || ""}: ${detErr.error || detErr.status}`,
    });
  }
}

function logDetectionSummary(record, targetCount, { defaultPipeline = null, emitLog }) {
  const etfPart =
    Array.isArray(record.skippedEtfSymbols) && record.skippedEtfSymbols.length > 0
      ? `，跳过 ${record.skippedEtfSymbols.length} 个 ETF`
      : "";
  emitLog({
    level: "info",
    pipeline: defaultPipeline,
    message: `检测完成：扫描 ${record.totalStarred} 个标的，待执行 ${targetCount} 项，智能跳过 ${record.upToDateSymbols.length} 个已有最新数据标的${etfPart}${record.skippedSymbols.length > 0 ? `，超出上限延后 ${record.skippedSymbols.length} 个` : ""}`,
  });
}

function finalizeRecordStatus({ record, abortRequested, emitLog }) {
  if (abortRequested) {
    record.status = "cancelled";
    emitLog({ level: "warn", message: "任务已停止。" });
  } else if (record.failedSymbols.length > 0) {
    record.status = "partial_error";
    emitLog({
      level: "warn",
      message: `任务结束（部分失败）：完成 ${record.completedSymbols.length} 个，失败 ${record.failedSymbols.length} 个，智能跳过 ${record.upToDateSymbols.length} 个`,
    });
  } else {
    record.status = "completed";
    emitLog({
      level: "success",
      message: `任务完成：完成 ${record.completedSymbols.length} 个，智能跳过 ${record.upToDateSymbols.length} 个`,
    });
  }
}

function createInitialRunRecord({
  runId,
  trigger,
  dryRun,
  smartSkip,
  scope,
  pipelines = null,
  startedAt,
}) {
  return {
    runId,
    trigger,
    dryRun: Boolean(dryRun),
    smartSkip: Boolean(smartSkip),
    scope,
    ...(Array.isArray(pipelines) ? { pipelines, pipelineResults: {} } : {}),
    startedAt,
    finishedAt: null,
    status: "running",
    totalStarred: 0,
    dueSymbols: [],
    upToDateSymbols: [],
    skippedEtfSymbols: [],
    completedSymbols: [],
    cascadedDraftSymbols: [],
    failedSymbols: [],
    skippedSymbols: [],
    symbolPipelineStates: {},
    detectorErrors: [],
    screenerRefreshed: false,
    error: null,
  };
}

function buildToolCallLogPayload({ pipeline, symbol, evt }) {
  const toolName = evt?.toolName || "tool";
  let detail = null;
  if (evt?.args && typeof evt.args === "object") {
    detail = JSON.stringify(evt.args).slice(0, 140) || null;
  } else if (typeof evt?.rawInfo === "string") {
    detail = evt.rawInfo.slice(0, 140) || null;
  }
  return {
    level: "tool",
    pipeline,
    symbol,
    message: `调用工具 ${toolName}`,
    detail,
  };
}

function handleRunError({ err, record, abortRequested, emitLog }) {
  if (err?.cancelled || abortRequested) {
    record.status = "cancelled";
    emitLog({ level: "warn", message: "任务已取消。" });
  } else {
    record.status = "error";
    record.error = err instanceof Error ? err.message : String(err);
    emitLog({ level: "error", message: `任务异常: ${record.error}` });
  }
}

function createSchedulerLogStore({ runsDir, maxLogFiles = 30 }) {
  const logsDir = path.join(runsDir, "logs");
  const runsLogPath = path.join(runsDir, "runs.jsonl");
  const activeRunLogs = new Map();

  function clampLimit(limit) {
    return typeof limit === "number" && Number.isFinite(limit) && limit > 0
      ? Math.min(2000, Math.max(1, Math.floor(limit)))
      : 500;
  }

  function startRun(runId) {
    if (runId) {
      activeRunLogs.set(runId, []);
    }
  }

  function clearRun(runId) {
    if (runId) {
      activeRunLogs.delete(runId);
    }
  }

  function readRecentRuns(limit = 20) {
    try {
      if (!fs.existsSync(runsLogPath)) return [];
      const lines = fs
        .readFileSync(runsLogPath, "utf8")
        .split(/\r?\n/)
        .filter(Boolean);
      const parsed = [];
      for (const line of lines.slice(-limit).reverse()) {
        try {
          parsed.push(JSON.parse(line));
        } catch {
          // Skip malformed lines cleanly.
        }
      }
      return parsed;
    } catch {
      return [];
    }
  }

  function appendRunRecord(record) {
    fs.mkdirSync(runsDir, { recursive: true, mode: 0o700 });
    fs.appendFileSync(runsLogPath, `${JSON.stringify(record)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  function ensureLogsDir() {
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true, mode: 0o700 });
    } else {
      try {
        fs.chmodSync(logsDir, 0o700);
      } catch {
        // Ignore chmod errors on platforms/filesystems that reject mode changes.
      }
    }
  }

  function resolveLogFilePath(runId) {
    if (!isValidRunId(runId)) {
      throw new Error(`Invalid scheduler runId: ${String(runId)}`);
    }
    const targetPath = path.resolve(logsDir, `${runId}.jsonl`);
    const resolvedLogsDir = path.resolve(logsDir);
    if (!targetPath.startsWith(`${resolvedLogsDir}${path.sep}`)) {
      throw new Error(`Unsafe scheduler log path for runId: ${String(runId)}`);
    }
    return targetPath;
  }

  function appendEntry(runId, entry) {
    ensureLogsDir();
    const filePath = resolveLogFilePath(runId);
    const line = `${JSON.stringify(entry)}\n`;
    fs.appendFileSync(filePath, line, { encoding: "utf8", mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Ignore chmod errors on platforms/filesystems that reject mode changes.
    }
  }

  function readEntries(runId, { limit = 500 } = {}) {
    if (!isValidRunId(runId)) {
      return { ok: false, runId: String(runId || ""), entries: [], error: "INVALID_RUN_ID" };
    }
    const filePath = resolveLogFilePath(runId);
    if (!fs.existsSync(filePath)) {
      return { ok: true, runId, entries: [], error: null };
    }
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const lines = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const entries = [];
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed === "object") {
            entries.push(parsed);
          }
        } catch {
          // Ignore malformed JSONL lines if a previous process exited mid-write.
        }
      }
      const boundedLimit = clampLimit(limit);
      const sliced = entries.length > boundedLimit ? entries.slice(-boundedLimit) : entries;
      return { ok: true, runId, entries: sliced, error: null };
    } catch (error) {
      return {
        ok: false,
        runId,
        entries: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  function pruneOldLogs() {
    try {
      if (!fs.existsSync(logsDir)) {
        return;
      }
      const limit =
        typeof maxLogFiles === "number" && Number.isFinite(maxLogFiles) && maxLogFiles > 0
          ? Math.floor(maxLogFiles)
          : 30;
      const files = fs
        .readdirSync(logsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
        .map((entry) => {
          const fullPath = path.join(logsDir, entry.name);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(fullPath).mtimeMs;
          } catch {
            mtimeMs = 0;
          }
          return { fullPath, mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      if (files.length <= limit) {
        return;
      }
      for (const stale of files.slice(limit)) {
        try {
          fs.unlinkSync(stale.fullPath);
        } catch {
          // Best-effort cleanup of oldest log files.
        }
      }
    } catch {
      // Retention cleanup is best-effort and must never throw out of scheduler teardown.
    }
  }

  function recordEntry(
    runId,
    {
      timestamp = new Date().toISOString(),
      level = "info",
      pipeline = null,
      symbol = null,
      message = "",
      detail = null,
    } = {},
  ) {
    const entry = {
      id: `${runId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      runId,
      timestamp,
      level,
      pipeline: pipeline || null,
      symbol: symbol || null,
      message: String(message || ""),
      detail: detail == null || detail === "" ? null : String(detail),
    };
    if (activeRunLogs.has(runId)) {
      const list = activeRunLogs.get(runId);
      list.push(entry);
      if (list.length > 2000) {
        list.splice(0, list.length - 2000);
      }
    }
    appendEntry(runId, entry);
    return entry;
  }

  function getLogs({ runId = null, activeRunId = null, limit = 500 } = {}) {
    const targetId =
      runId != null && String(runId).trim() !== ""
        ? String(runId)
        : activeRunId || readRecentRuns(1)[0]?.runId || null;

    if (!targetId) {
      return { ok: true, runId: null, entries: [], error: null };
    }
    if (!isValidRunId(targetId)) {
      return { ok: false, runId: targetId, entries: [], error: "INVALID_RUN_ID" };
    }
    if (activeRunLogs.has(targetId)) {
      const list = activeRunLogs.get(targetId) || [];
      const bounded = clampLimit(limit);
      const sliced = list.length > bounded ? list.slice(-bounded) : [...list];
      return { ok: true, runId: targetId, entries: sliced, error: null };
    }
    return readEntries(targetId, { limit });
  }

  return {
    logsDir,
    startRun,
    clearRun,
    readRecentRuns,
    appendRunRecord,
    appendEntry,
    recordEntry,
    readEntries,
    getLogs,
    pruneOldLogs,
  };
}

function cloneSymbolPipelineStates(states) {
  const out = {};
  if (!states || typeof states !== "object") return out;
  for (const [sym, steps] of Object.entries(states)) {
    if (steps && typeof steps === "object") {
      out[sym] = { ...steps };
    }
  }
  return out;
}

function buildInitialSymbolPipelineStates(symbols, pipelines) {
  const initialStates = {};
  if (!Array.isArray(symbols) || !Array.isArray(pipelines)) return initialStates;
  for (const rawSym of symbols) {
    if (typeof rawSym !== "string") continue;
    const clean = rawSym.trim().toUpperCase();
    if (!clean) continue;
    initialStates[clean] = {};
    for (const pipe of pipelines) {
      initialStates[clean][pipe] = "pending";
    }
  }
  return initialStates;
}

function applyDetectionToSymbolPipelineStates({
  symbolPipelineStates,
  detection,
  targetPerPipeline,
  effectivePipelines,
  multiPipeline,
  smartSkip,
}) {
  const detectedSymbolOrder = [];
  const seenDetected = new Set();
  const addOrderedSym = (rawSym) => {
    if (typeof rawSym !== "string") return;
    const clean = rawSym.trim().toUpperCase();
    if (clean && !seenDetected.has(clean)) {
      seenDetected.add(clean);
      detectedSymbolOrder.push(clean);
    }
  };
  if (Array.isArray(detection?.symbols)) {
    for (const s of detection.symbols) addOrderedSym(s);
  }

  const pipeSets = {};
  for (const pipe of effectivePipelines) {
    const pipeBucket = multiPipeline ? detection?.pipelines?.[pipe] : detection;
    const normalizeSet = (arr) => {
      const set = new Set();
      if (!Array.isArray(arr)) return set;
      for (const item of arr) {
        const rawSym = typeof item?.symbol === "string" ? item.symbol : "";
        const clean = rawSym.trim().toUpperCase();
        if (clean) {
          set.add(clean);
          addOrderedSym(clean);
        }
      }
      return set;
    };
    pipeSets[pipe] = {
      dueSet: normalizeSet(pipeBucket?.due),
      upToDateSet: normalizeSet(pipeBucket?.up_to_date),
      skippedSet: normalizeSet(pipeBucket?.skipped),
      targetSet: normalizeSet(targetPerPipeline?.[pipe]),
    };
  }

  for (const pipe of effectivePipelines) {
    const { dueSet, upToDateSet, skippedSet, targetSet } = pipeSets[pipe];
    for (const sym of detectedSymbolOrder) {
      if (!symbolPipelineStates[sym]) symbolPipelineStates[sym] = {};
      if (targetSet.has(sym)) {
        symbolPipelineStates[sym][pipe] = "queued";
      } else if (skippedSet.has(sym)) {
        symbolPipelineStates[sym][pipe] = "skipped";
      } else if (smartSkip && upToDateSet.has(sym)) {
        symbolPipelineStates[sym][pipe] = "skipped";
      } else if (dueSet.has(sym) || (!smartSkip && upToDateSet.has(sym))) {
        symbolPipelineStates[sym][pipe] = "deferred";
      } else {
        symbolPipelineStates[sym][pipe] = "pending";
      }
    }
  }
}

function markUnfinishedStatesCancelled(symbolPipelineStates) {
  if (!symbolPipelineStates || typeof symbolPipelineStates !== "object") return;
  for (const steps of Object.values(symbolPipelineStates)) {
    if (!steps || typeof steps !== "object") continue;
    for (const [pipeKey, stVal] of Object.entries(steps)) {
      if (stVal === "running" || stVal === "queued" || stVal === "pending") {
        steps[pipeKey] = "cancelled";
      }
    }
  }
}

module.exports = {
  applyDetectionToSymbolPipelineStates,
  atomicWritePrivateJson,
  buildInitialSymbolPipelineStates,
  buildToolCallLogPayload,
  cloneSymbolPipelineStates,
  createInitialRunRecord,
  isValidRunId,
  createSchedulerLogStore,
  finalizeRecordStatus,
  handleRunError,
  logDetectionSummary,
  logDetectorErrors,
  markUnfinishedStatesCancelled,
};
