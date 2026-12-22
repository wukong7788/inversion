export const WEEKDAY_LABELS = [
  { value: 1, label: "周一" },
  { value: 2, label: "周二" },
  { value: 3, label: "周三" },
  { value: 4, label: "周四" },
  { value: 5, label: "周五" },
  { value: 6, label: "周六" },
  { value: 0, label: "周日" },
] as const;

export const ALL_PIPELINES: SchedulerPipelineName[] = [
  "earnings_watch",
  "analyst_benchmark",
  "narrative_pulse",
  "thesis_deduction",
];

export const BASE_PIPELINE_META: ReadonlyArray<{
  key: "earnings_watch" | "analyst_benchmark" | "narrative_pulse";
  title: string;
  shortLabel: string;
  desc: string;
}> = [
  {
    key: "earnings_watch",
    title: "财报基石 · Earnings",
    shortLabel: "财报基石",
    desc: "SEC 10-Q/8-K 增量检测与原文 SHA256 对账",
  },
  {
    key: "analyst_benchmark",
    title: "行业对决 · Analyst",
    shortLabel: "行业对决",
    desc: "Big Tech v2 / SaaS v6 同业横向对比表",
  },
  {
    key: "narrative_pulse",
    title: "叙事脉搏 · Narrative",
    shortLabel: "叙事脉搏",
    desc: "Agy Hydrogen 全网新闻检索与 SEC 8-K/13F 事件",
  },
];

export const PIPELINE_LABEL_MAP: Record<SchedulerPipelineName, string> = {
  earnings_watch: "财报基石",
  analyst_benchmark: "行业对决",
  narrative_pulse: "叙事脉搏",
  thesis_deduction: "逻辑推演草稿",
};

export const DEFAULT_SCOPE: SchedulerScopeConfig = {
  type: "starred",
  groupName: "",
  symbol: "",
};

export const DEFAULT_PIPELINES: SchedulerPipelinesConfig = {
  earnings_watch: {
    enabled: true,
    scheduleType: "weekdays",
    timeLocal: "07:30",
    weeklyDay: 6,
    cli: "agy",
    model: "gemini-4-hydrogen",
    effort: "medium",
  },
  analyst_benchmark: {
    enabled: false,
    scheduleType: "weekly",
    timeLocal: "09:00",
    weeklyDay: 6,
    cli: "agy",
    model: "gemini-4-hydrogen",
    effort: "medium",
  },
  narrative_pulse: {
    enabled: true,
    scheduleType: "weekly",
    timeLocal: "20:00",
    weeklyDay: 0,
    cli: "agy",
    model: "gemini-4-hydrogen",
    effort: "medium",
    newsEngine: "agy_hydrogen",
  },
  thesis_deduction: {
    enabled: true,
    triggerMode: "cascade_draft",
    outputMode: "draft",
    cli: "agy",
    model: "gemini-4-hydrogen",
    effort: "high",
    redTeamModel: "gemini-4-neon",
    redTeamEffort: "high",
  },
};

export const MIN_MAX_CONCURRENCY = 1;
export const MAX_MAX_CONCURRENCY = 4;

export const MAX_CONCURRENCY_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: "1（串行）" },
  { value: 2, label: "2（推荐）" },
  { value: 3, label: "3" },
  { value: 4, label: "4" },
];

export function parseMaxConcurrency(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= MIN_MAX_CONCURRENCY && raw <= MAX_MAX_CONCURRENCY
      ? raw
      : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) &&
      parsed >= MIN_MAX_CONCURRENCY &&
      parsed <= MAX_MAX_CONCURRENCY
      ? parsed
      : null;
  }
  return null;
}

export const DEFAULT_SCHEDULER_FORM: SchedulerSettings & {
  scope: SchedulerScopeConfig;
  pipelines: SchedulerPipelinesConfig;
} = {
  enabled: false,
  scheduleType: "weekdays",
  timeLocal: "07:30",
  weeklyDay: 6,
  cli: "agy",
  model: "gemini-4-hydrogen",
  effort: "medium",
  maxSymbolsPerRun: 10,
  maxConcurrency: 2,
  autoRefreshScreener: true,
  scope: DEFAULT_SCOPE,
  pipelines: DEFAULT_PIPELINES,
};

export function isRecordObj(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const SYMBOL_INPUT_RE = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;

export function sanitizeSymbolInput(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (!clean || clean.includes("..") || !SYMBOL_INPUT_RE.test(clean)) return "";
  return clean;
}

export function normalizeScopeConfig(raw: unknown): SchedulerScopeConfig {
  if (!isRecordObj(raw)) return { ...DEFAULT_SCOPE };
  const rawType = raw.type;
  const type: SchedulerScopeType =
    rawType === "all" || rawType === "group" || rawType === "symbol" || rawType === "starred"
      ? rawType
      : "starred";
  const groupName = typeof raw.groupName === "string" ? raw.groupName.trim().slice(0, 40) : "";
  const symbol = typeof raw.symbol === "string" ? sanitizeSymbolInput(raw.symbol) : "";
  const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : undefined;
  return { type, groupName, symbol, ...(label ? { label } : {}) };
}

function mergePipelineSchedule(
  raw: unknown,
  fallback: SchedulerPipelineScheduleConfig,
): SchedulerPipelineScheduleConfig {
  if (!isRecordObj(raw)) return { ...fallback };
  const st = raw.scheduleType;
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled,
    scheduleType:
      st === "weekdays" || st === "daily" || st === "weekly" ? st : fallback.scheduleType,
    timeLocal:
      typeof raw.timeLocal === "string" && raw.timeLocal.trim()
        ? raw.timeLocal
        : fallback.timeLocal,
    weeklyDay:
      typeof raw.weeklyDay === "number" && Number.isInteger(raw.weeklyDay)
        ? raw.weeklyDay
        : fallback.weeklyDay,
    cli: raw.cli === "codex" || raw.cli === "agy" ? raw.cli : fallback.cli,
    model: typeof raw.model === "string" && raw.model.trim() ? raw.model : fallback.model,
    effort: typeof raw.effort === "string" && raw.effort.trim() ? raw.effort : fallback.effort,
    newsEngine: typeof raw.newsEngine === "string" ? raw.newsEngine : fallback.newsEngine,
  };
}

export function mergePipelines(raw: unknown): SchedulerPipelinesConfig {
  if (!isRecordObj(raw)) {
    return {
      earnings_watch: { ...DEFAULT_PIPELINES.earnings_watch },
      analyst_benchmark: { ...DEFAULT_PIPELINES.analyst_benchmark },
      narrative_pulse: { ...DEFAULT_PIPELINES.narrative_pulse },
      thesis_deduction: { ...DEFAULT_PIPELINES.thesis_deduction },
    };
  }
  const tdRaw = isRecordObj(raw.thesis_deduction) ? raw.thesis_deduction : {};
  return {
    earnings_watch: mergePipelineSchedule(raw.earnings_watch, DEFAULT_PIPELINES.earnings_watch),
    analyst_benchmark: mergePipelineSchedule(
      raw.analyst_benchmark,
      DEFAULT_PIPELINES.analyst_benchmark,
    ),
    narrative_pulse: mergePipelineSchedule(raw.narrative_pulse, DEFAULT_PIPELINES.narrative_pulse),
    thesis_deduction: {
      enabled:
        typeof tdRaw.enabled === "boolean"
          ? tdRaw.enabled
          : DEFAULT_PIPELINES.thesis_deduction.enabled,
      triggerMode:
        tdRaw.triggerMode === "manual_only" || tdRaw.triggerMode === "cascade_draft"
          ? tdRaw.triggerMode
          : DEFAULT_PIPELINES.thesis_deduction.triggerMode,
      outputMode: "draft",
      cli:
        tdRaw.cli === "codex" || tdRaw.cli === "agy"
          ? tdRaw.cli
          : DEFAULT_PIPELINES.thesis_deduction.cli,
      model:
        typeof tdRaw.model === "string" && tdRaw.model.trim()
          ? tdRaw.model
          : DEFAULT_PIPELINES.thesis_deduction.model,
      effort:
        typeof tdRaw.effort === "string" && tdRaw.effort.trim()
          ? tdRaw.effort
          : DEFAULT_PIPELINES.thesis_deduction.effort,
      redTeamModel:
        typeof tdRaw.redTeamModel === "string" && tdRaw.redTeamModel.trim()
          ? tdRaw.redTeamModel
          : DEFAULT_PIPELINES.thesis_deduction.redTeamModel,
      redTeamEffort:
        typeof tdRaw.redTeamEffort === "string" && tdRaw.redTeamEffort.trim()
          ? tdRaw.redTeamEffort
          : DEFAULT_PIPELINES.thesis_deduction.redTeamEffort,
    },
  };
}

export function mergeSchedulerSettings(raw: unknown): SchedulerSettings & {
  scope: SchedulerScopeConfig;
  pipelines: SchedulerPipelinesConfig;
} {
  if (!isRecordObj(raw)) {
    return {
      ...DEFAULT_SCHEDULER_FORM,
      scope: { ...DEFAULT_SCOPE },
      pipelines: mergePipelines(null),
    };
  }
  const st = raw.scheduleType;
  const maxSym = Number(raw.maxSymbolsPerRun);
  const parsedDay = Number(raw.weeklyDay);
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_SCHEDULER_FORM.enabled,
    scheduleType:
      st === "weekdays" || st === "daily" || st === "weekly"
        ? st
        : DEFAULT_SCHEDULER_FORM.scheduleType,
    timeLocal:
      typeof raw.timeLocal === "string" && raw.timeLocal.trim()
        ? raw.timeLocal
        : DEFAULT_SCHEDULER_FORM.timeLocal,
    weeklyDay:
      Number.isInteger(parsedDay) && parsedDay >= 0 && parsedDay <= 6
        ? parsedDay
        : DEFAULT_SCHEDULER_FORM.weeklyDay,
    cli: raw.cli === "codex" || raw.cli === "agy" ? raw.cli : DEFAULT_SCHEDULER_FORM.cli,
    model:
      typeof raw.model === "string" && raw.model.trim() ? raw.model : DEFAULT_SCHEDULER_FORM.model,
    effort:
      typeof raw.effort === "string" && raw.effort.trim()
        ? raw.effort
        : DEFAULT_SCHEDULER_FORM.effort,
    maxSymbolsPerRun:
      Number.isInteger(maxSym) && maxSym >= 1 && maxSym <= 20
        ? maxSym
        : DEFAULT_SCHEDULER_FORM.maxSymbolsPerRun,
    maxConcurrency:
      parseMaxConcurrency(raw.maxConcurrency) ?? DEFAULT_SCHEDULER_FORM.maxConcurrency,
    autoRefreshScreener:
      typeof raw.autoRefreshScreener === "boolean"
        ? raw.autoRefreshScreener
        : DEFAULT_SCHEDULER_FORM.autoRefreshScreener,
    scope: normalizeScopeConfig(raw.scope),
    pipelines: mergePipelines(raw.pipelines),
  };
}

export function formatRunStatusLabel(status: string): string {
  switch (status) {
    case "completed":
      return "完成";
    case "partial_error":
      return "部分失败";
    case "cancelled":
      return "已停止";
    case "error":
      return "失败";
    default:
      return "运行中";
  }
}

export function formatScopeBadge(scope?: SchedulerScopeConfig | null): string {
  if (!scope) return "星标标的";
  if (scope.label) return scope.label;
  if (scope.type === "all") return "全部标的";
  if (scope.type === "group") return `分组: ${scope.groupName || "未选择"}`;
  if (scope.type === "symbol") return `单标的: ${scope.symbol || "未指定"}`;
  return "星标标的";
}

export function formatCompactTime(iso?: string | null): string {
  if (!iso || iso.length < 16) return "-";
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
}

export function extractDueSummary(detection: unknown): string[] {
  if (!isRecordObj(detection)) return [];
  const syms = new Set<string>();
  const topDue = detection.due;
  if (Array.isArray(topDue)) {
    for (const item of topDue) {
      if (isRecordObj(item) && typeof item.symbol === "string" && item.symbol.trim()) {
        syms.add(item.symbol.trim().toUpperCase());
      }
    }
  }
  const pipes = detection.pipelines;
  if (isRecordObj(pipes)) {
    for (const pipeVal of Object.values(pipes)) {
      if (!isRecordObj(pipeVal) || !Array.isArray(pipeVal.due)) continue;
      for (const item of pipeVal.due) {
        if (isRecordObj(item) && typeof item.symbol === "string" && item.symbol.trim()) {
          syms.add(item.symbol.trim().toUpperCase());
        }
      }
    }
  }
  return Array.from(syms);
}

function asStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string");
}

function isPipelineName(raw: unknown): raw is SchedulerPipelineName {
  return (
    raw === "earnings_watch" ||
    raw === "analyst_benchmark" ||
    raw === "narrative_pulse" ||
    raw === "thesis_deduction"
  );
}

const VALID_STEP_STATUSES = new Set<SchedulerStepStatus>([
  "pending",
  "queued",
  "running",
  "completed",
  "skipped",
  "deferred",
  "failed",
  "cancelled",
]);

function isStepStatus(raw: unknown): raw is SchedulerStepStatus {
  return typeof raw === "string" && VALID_STEP_STATUSES.has(raw as SchedulerStepStatus);
}

export function parseSymbolPipelineStates(raw: unknown): SchedulerSymbolPipelineStates | undefined {
  if (!isRecordObj(raw)) return undefined;
  const out: SchedulerSymbolPipelineStates = {};
  let hasAny = false;
  for (const [sym, stepsRaw] of Object.entries(raw)) {
    const cleanSym = sanitizeSymbolInput(sym);
    if (!cleanSym || !isRecordObj(stepsRaw)) continue;
    const steps: Partial<Record<SchedulerPipelineName, SchedulerStepStatus>> = {};
    let hasStep = false;
    for (const [pipeKey, stepVal] of Object.entries(stepsRaw)) {
      if (isPipelineName(pipeKey) && isStepStatus(stepVal)) {
        steps[pipeKey] = stepVal;
        hasStep = true;
      }
    }
    if (hasStep) {
      out[cleanSym] = steps;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function parseSchedulerActiveRun(raw: unknown): SchedulerActiveRun | null {
  if (!isRecordObj(raw)) return null;
  if (
    typeof raw.runId !== "string" ||
    typeof raw.startedAt !== "string" ||
    typeof raw.phase !== "string"
  ) {
    return null;
  }
  const rawPipes = Array.isArray(raw.pipelines) ? raw.pipelines.filter(isPipelineName) : [];
  const pipelines =
    rawPipes.length > 0 ? ALL_PIPELINES.filter((p) => rawPipes.includes(p)) : undefined;
  const symbolPipelineStates = parseSymbolPipelineStates(raw.symbolPipelineStates);
  return {
    runId: raw.runId,
    trigger: typeof raw.trigger === "string" ? raw.trigger : "manual",
    dryRun: Boolean(raw.dryRun),
    ...(isRecordObj(raw.scope) ? { scope: normalizeScopeConfig(raw.scope) } : {}),
    ...(typeof raw.smartSkip === "boolean" ? { smartSkip: raw.smartSkip } : {}),
    ...(pipelines && pipelines.length > 0 ? { pipelines } : {}),
    ...(symbolPipelineStates ? { symbolPipelineStates } : {}),
    startedAt: raw.startedAt,
    phase: raw.phase,
    currentSymbol: typeof raw.currentSymbol === "string" ? raw.currentSymbol : null,
    processedCount:
      typeof raw.processedCount === "number" && Number.isFinite(raw.processedCount)
        ? raw.processedCount
        : 0,
    totalDue: typeof raw.totalDue === "number" && Number.isFinite(raw.totalDue) ? raw.totalDue : 0,
  };
}

export function parseSchedulerRunRecord(raw: unknown): SchedulerRunRecord | null {
  if (!isRecordObj(raw)) return null;
  if (
    typeof raw.runId !== "string" ||
    typeof raw.startedAt !== "string" ||
    typeof raw.status !== "string"
  ) {
    return null;
  }

  const failedSymbols: Array<{ symbol: string; pipeline?: string; error: string }> = [];
  if (Array.isArray(raw.failedSymbols)) {
    for (const item of raw.failedSymbols) {
      if (!isRecordObj(item) || typeof item.symbol !== "string") continue;
      failedSymbols.push({
        symbol: item.symbol,
        ...(typeof item.pipeline === "string" ? { pipeline: item.pipeline } : {}),
        error: typeof item.error === "string" ? item.error : "未知错误",
      });
    }
  }

  const detectorErrors: Array<{
    symbol: string;
    pipeline?: string;
    status: string;
    error: string | null;
  }> = [];
  if (Array.isArray(raw.detectorErrors)) {
    for (const item of raw.detectorErrors) {
      if (!isRecordObj(item) || typeof item.symbol !== "string") continue;
      detectorErrors.push({
        symbol: item.symbol,
        ...(typeof item.pipeline === "string" ? { pipeline: item.pipeline } : {}),
        status: typeof item.status === "string" ? item.status : "ERROR",
        error: typeof item.error === "string" ? item.error : null,
      });
    }
  }

  const rawPipes = Array.isArray(raw.pipelines) ? raw.pipelines.filter(isPipelineName) : [];
  const pipelines =
    rawPipes.length > 0 ? ALL_PIPELINES.filter((p) => rawPipes.includes(p)) : undefined;
  const symbolPipelineStates = parseSymbolPipelineStates(raw.symbolPipelineStates);

  return {
    runId: raw.runId,
    trigger: typeof raw.trigger === "string" ? raw.trigger : "manual",
    dryRun: Boolean(raw.dryRun),
    smartSkip: raw.smartSkip !== false,
    ...(isRecordObj(raw.scope) ? { scope: normalizeScopeConfig(raw.scope) } : {}),
    ...(pipelines && pipelines.length > 0 ? { pipelines } : {}),
    ...(symbolPipelineStates ? { symbolPipelineStates } : {}),
    startedAt: raw.startedAt,
    finishedAt: typeof raw.finishedAt === "string" ? raw.finishedAt : null,
    status: raw.status,
    totalStarred:
      typeof raw.totalStarred === "number" && Number.isFinite(raw.totalStarred)
        ? raw.totalStarred
        : 0,
    dueSymbols: asStringList(raw.dueSymbols),
    upToDateSymbols: asStringList(raw.upToDateSymbols),
    completedSymbols: asStringList(raw.completedSymbols),
    ...(Array.isArray(raw.cascadedDraftSymbols)
      ? { cascadedDraftSymbols: asStringList(raw.cascadedDraftSymbols) }
      : {}),
    failedSymbols,
    skippedSymbols: asStringList(raw.skippedSymbols),
    detectorErrors,
    screenerRefreshed: Boolean(raw.screenerRefreshed),
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

export function parseSchedulerStatus(raw: unknown): SchedulerStatus | null {
  if (!isRecordObj(raw) || typeof raw.running !== "boolean") return null;
  const recentRaw = Array.isArray(raw.recentRuns) ? raw.recentRuns : [];
  const recentRuns = recentRaw
    .map(parseSchedulerRunRecord)
    .filter((r): r is SchedulerRunRecord => r !== null);
  return {
    settings: mergeSchedulerSettings(raw.settings),
    running: raw.running,
    activeRun: parseSchedulerActiveRun(raw.activeRun),
    recentRuns,
  };
}

function isLogLevel(raw: unknown): raw is SchedulerLogLevel {
  return (
    raw === "info" ||
    raw === "skip" ||
    raw === "tool" ||
    raw === "success" ||
    raw === "warn" ||
    raw === "error"
  );
}

export function parseSchedulerLogEntry(raw: unknown): SchedulerLogEntry | null {
  if (!isRecordObj(raw)) return null;
  if (
    typeof raw.runId !== "string" ||
    typeof raw.timestamp !== "string" ||
    typeof raw.message !== "string"
  ) {
    return null;
  }
  const id =
    typeof raw.id === "string" && raw.id.length > 0
      ? raw.id
      : `${raw.runId}_${raw.timestamp}_${raw.message.slice(0, 16)}`;
  return {
    id,
    runId: raw.runId,
    timestamp: raw.timestamp,
    level: isLogLevel(raw.level) ? raw.level : "info",
    pipeline: isPipelineName(raw.pipeline) ? raw.pipeline : null,
    symbol: typeof raw.symbol === "string" ? raw.symbol : null,
    message: raw.message,
    detail: typeof raw.detail === "string" ? raw.detail : null,
  };
}

export function parseSchedulerLogsResponse(raw: unknown): SchedulerLogsResponse | null {
  if (!isRecordObj(raw) || typeof raw.ok !== "boolean") return null;
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  const entries = rawEntries
    .map(parseSchedulerLogEntry)
    .filter((entry): entry is SchedulerLogEntry => entry !== null);
  return {
    ok: raw.ok,
    runId: typeof raw.runId === "string" ? raw.runId : null,
    entries,
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

export type ManualTriggerDraft = {
  scopeType: SchedulerScopeType;
  selectedGroup: string;
  symbolInput: string;
  selectedPipelines: SchedulerPipelineName[];
  smartSkip: boolean;
  overrideMaxConcurrency: number | null;
};

export function deriveFallbackActiveRunBoard({
  activeRun,
  logEntries,
  starred,
  allSymbols,
  groups,
  selectedPipelines,
}: {
  activeRun: SchedulerActiveRun;
  logEntries: SchedulerLogEntry[];
  starred: string[];
  allSymbols: string[];
  groups: ReadonlyArray<{ name: string; symbols: string[] }>;
  selectedPipelines: SchedulerPipelineName[];
}): {
  pipelines: SchedulerPipelineName[];
  symbolStates: SchedulerSymbolPipelineStates;
} | null {
  const matchingLogs = logEntries.filter((entry) => entry.runId === activeRun.runId);
  const rawPhase = activeRun.phase.startsWith("running_")
    ? activeRun.phase.slice("running_".length)
    : activeRun.phase;
  const phasePipe = isPipelineName(rawPhase) ? rawPhase : null;

  const symbols: string[] = [];
  const seenSyms = new Set<string>();
  const addSym = (raw: string | null | undefined) => {
    const clean = raw ? sanitizeSymbolInput(raw) : "";
    if (clean && !seenSyms.has(clean)) {
      seenSyms.add(clean);
      symbols.push(clean);
    }
  };

  if (activeRun.scope?.type === "symbol") {
    addSym(activeRun.scope.symbol);
  } else if (activeRun.scope?.type === "group") {
    const grp = groups.find((g) => g.name === activeRun.scope?.groupName);
    if (grp) {
      for (const s of grp.symbols) addSym(s);
    }
  } else if (activeRun.scope?.type === "all") {
    for (const s of allSymbols) addSym(s);
  } else if (activeRun.scope?.type === "starred") {
    for (const s of starred) addSym(s);
  }

  if (activeRun.currentSymbol) {
    for (const part of activeRun.currentSymbol.split(",")) {
      addSym(part);
    }
  }
  for (const entry of matchingLogs) {
    addSym(entry.symbol);
  }

  if (symbols.length === 0) return null;

  let pipelines: SchedulerPipelineName[];
  if (activeRun.pipelines && activeRun.pipelines.length > 0) {
    pipelines = ALL_PIPELINES.filter((p) => activeRun.pipelines!.includes(p));
  } else {
    let detectedTrackPipes: SchedulerPipelineName[] | null = null;
    const pipeSet = new Set<SchedulerPipelineName>();
    for (const entry of matchingLogs) {
      if (entry.pipeline) pipeSet.add(entry.pipeline);
      const trackMatch = entry.message.match(/轨道：([^）)]+)/);
      if (trackMatch) {
        const parsed = trackMatch[1]
          .split(",")
          .map((s) => s.trim())
          .filter(isPipelineName);
        if (parsed.length > 0) {
          detectedTrackPipes = parsed;
        }
      }
    }
    if (detectedTrackPipes) {
      for (const p of detectedTrackPipes) pipeSet.add(p);
    } else {
      for (const p of selectedPipelines) pipeSet.add(p);
    }
    if (phasePipe) pipeSet.add(phasePipe);
    pipelines = ALL_PIPELINES.filter((p) => pipeSet.has(p));
    if (pipelines.length === 0) pipelines = ["earnings_watch"];
  }

  const symbolStates: SchedulerSymbolPipelineStates = {};
  for (const sym of symbols) {
    const steps: Partial<Record<SchedulerPipelineName, SchedulerStepStatus>> = {};
    for (const pipe of pipelines) steps[pipe] = "pending";
    symbolStates[sym] = steps;
  }

  for (const entry of matchingLogs) {
    const sym = entry.symbol ? sanitizeSymbolInput(entry.symbol) : "";
    const pipe = entry.pipeline;
    if (!sym || !pipe) continue;
    if (!symbolStates[sym]) {
      symbolStates[sym] = {};
      for (const p of pipelines) symbolStates[sym][p] = "pending";
    }
    if (entry.level === "skip") {
      symbolStates[sym][pipe] = entry.message.includes("超出单次上限") ? "deferred" : "skipped";
    } else if (entry.level === "warn" && entry.message.includes("超出单次上限")) {
      symbolStates[sym][pipe] = "deferred";
    } else if (entry.level === "success") {
      symbolStates[sym][pipe] = "completed";
    } else if (entry.level === "error") {
      symbolStates[sym][pipe] = "failed";
    } else if (
      entry.level === "tool" ||
      (entry.level === "info" &&
        (entry.message.includes("开始执行") || entry.message.includes("级联生成")))
    ) {
      symbolStates[sym][pipe] = "running";
    } else if (entry.level === "info" && entry.message.includes("级联加入")) {
      symbolStates[sym][pipe] = "queued";
    }
  }

  if (phasePipe && activeRun.currentSymbol) {
    for (const part of activeRun.currentSymbol.split(",")) {
      const sym = sanitizeSymbolInput(part);
      if (!sym || !symbolStates[sym]) continue;
      const curState = symbolStates[sym][phasePipe];
      const isNonTerminal =
        curState === undefined || curState === "pending" || curState === "queued";
      const hasOtherRunningPipe = Object.entries(symbolStates[sym]).some(
        ([k, v]) => k !== phasePipe && v === "running",
      );
      if (isNonTerminal && !hasOtherRunningPipe) {
        symbolStates[sym][phasePipe] = "running";
      }
    }
  }

  return { pipelines, symbolStates };
}

export function extractUpToDateSummary(detection: unknown): string[] {
  if (!isRecordObj(detection)) return [];
  const symbols = new Set<string>();
  if (Array.isArray(detection.up_to_date)) {
    for (const item of detection.up_to_date) {
      if (isRecordObj(item) && typeof item.symbol === "string") {
        symbols.add(item.symbol);
      }
    }
  }
  if (isRecordObj(detection.pipelines)) {
    for (const pipe of Object.values(detection.pipelines)) {
      if (!isRecordObj(pipe) || !Array.isArray(pipe.up_to_date)) continue;
      for (const item of pipe.up_to_date) {
        if (isRecordObj(item) && typeof item.symbol === "string") {
          symbols.add(item.symbol);
        }
      }
    }
  }
  return Array.from(symbols);
}
