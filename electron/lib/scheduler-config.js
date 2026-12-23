const crypto = require("node:crypto");
const fs = require("fs");
const path = require("path");
const { normalizeEffort } = require("./agy-runner");

const PIPELINE_ORDER = [
  "earnings_watch",
  "analyst_benchmark",
  "narrative_pulse",
  "thesis_deduction",
];

const DEFAULT_PIPELINE_SETTINGS = {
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

const DEFAULT_SCHEDULER_SCOPE = {
  type: "starred",
  groupName: "",
  symbol: "",
};

const DEFAULT_WATCHLIST_GROUPS = [
  { name: "Mag 7", symbols: ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA"] },
  { name: "AI & Cloud", symbols: ["PLTR", "CRM", "NOW", "CRWD", "SNOW", "NET", "MDB"] },
  { name: "Semiconductors", symbols: ["TSM", "AVGO", "AMD", "ASML", "SMH"] },
  { name: "Core ETFs", symbols: ["SPY", "QQQ", "IWM", "GLD", "TLT"] },
];

const DEFAULT_MAX_CONCURRENCY = 2;
const MIN_MAX_CONCURRENCY = 1;
const MAX_MAX_CONCURRENCY = 4;

const DEFAULT_SCHEDULER_SETTINGS = {
  enabled: false,
  scheduleType: "weekdays",
  timeLocal: "07:30",
  weeklyDay: 6,
  cli: "agy",
  model: "",
  effort: "medium",
  maxSymbolsPerRun: 10,
  maxConcurrency: DEFAULT_MAX_CONCURRENCY,
  autoRefreshScreener: true,
  scope: DEFAULT_SCHEDULER_SCOPE,
  pipelines: DEFAULT_PIPELINE_SETTINGS,
};

function normalizeMaxConcurrency(raw, fallback = DEFAULT_MAX_CONCURRENCY) {
  const safeFallback =
    typeof fallback === "number" &&
    Number.isInteger(fallback) &&
    fallback >= MIN_MAX_CONCURRENCY &&
    fallback <= MAX_MAX_CONCURRENCY
      ? fallback
      : DEFAULT_MAX_CONCURRENCY;
  if (typeof raw === "boolean" || raw === null || raw === undefined) {
    return safeFallback;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return safeFallback;
    const parsedStr = Number(trimmed);
    return Number.isInteger(parsedStr) &&
      parsedStr >= MIN_MAX_CONCURRENCY &&
      parsedStr <= MAX_MAX_CONCURRENCY
      ? parsedStr
      : safeFallback;
  }
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= MIN_MAX_CONCURRENCY && raw <= MAX_MAX_CONCURRENCY
      ? raw
      : safeFallback;
  }
  return safeFallback;
}

const VALID_SCHEDULE_TYPES = new Set(["weekdays", "daily", "weekly"]);
const VALID_CLIS = new Set(["agy", "codex"]);
const VALID_TRIGGER_MODES = new Set(["cascade_draft", "manual_only"]);
const VALID_SCOPE_TYPES = new Set(["starred", "all", "group", "symbol"]);
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;

function sanitizeSymbolList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const clean = item.trim().toUpperCase();
    if (!clean || clean.includes("..") || !SYMBOL_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeSchedulerScope(rawScope, prevScope = DEFAULT_SCHEDULER_SCOPE) {
  const base =
    prevScope && typeof prevScope === "object" && !Array.isArray(prevScope)
      ? prevScope
      : DEFAULT_SCHEDULER_SCOPE;
  const src =
    rawScope && typeof rawScope === "object" && !Array.isArray(rawScope) ? rawScope : {};
  const type = VALID_SCOPE_TYPES.has(src.type)
    ? src.type
    : VALID_SCOPE_TYPES.has(base.type)
      ? base.type
      : "starred";
  const rawGroup = typeof src.groupName === "string" ? src.groupName : base.groupName || "";
  const groupName = rawGroup.trim().replace(/\s+/g, " ").slice(0, 40);
  const rawSym = typeof src.symbol === "string" ? src.symbol : base.symbol || "";
  const cleanSym = rawSym.trim().toUpperCase();
  const symbol =
    cleanSym && !cleanSym.includes("..") && SYMBOL_RE.test(cleanSym) ? cleanSym : "";
  return { type, groupName, symbol };
}

function formatScopeLabel(scope) {
  if (!scope || typeof scope !== "object") return "星标标的";
  if (scope.type === "all") return "全部标的";
  if (scope.type === "group") return `分组: ${scope.groupName || "未选择"}`;
  if (scope.type === "symbol") return `单标的: ${scope.symbol || "未指定"}`;
  return "星标标的";
}

function readStarredSymbols(dataDir) {
  try {
    const target = path.join(dataDir, "starred.json");
    if (!fs.existsSync(target)) return [];
    const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
    return sanitizeSymbolList(parsed);
  } catch {
    return [];
  }
}

function readWatchlistGroups(dataDir) {
  try {
    const target = path.join(dataDir, "watchlist.json");
    if (!fs.existsSync(target)) {
      return DEFAULT_WATCHLIST_GROUPS.map((g) => ({ name: g.name, symbols: [...g.symbols] }));
    }
    const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      Array.isArray(parsed.groups)
    ) {
      return parsed.groups
        .filter((g) => g && typeof g === "object" && typeof g.name === "string" && g.name.trim())
        .map((g) => ({
          name: g.name.trim().replace(/\s+/g, " ").slice(0, 40),
          symbols: sanitizeSymbolList(g.symbols),
        }));
    }
  } catch {
    // Fall back to default groups on corrupt watchlist.json
  }
  return DEFAULT_WATCHLIST_GROUPS.map((g) => ({ name: g.name, symbols: [...g.symbols] }));
}

function resolveScopeSymbols(dataDir, scope) {
  const norm = normalizeSchedulerScope(scope, DEFAULT_SCHEDULER_SCOPE);
  const meta = { ...norm, label: formatScopeLabel(norm) };
  if (norm.type === "starred") {
    return { symbols: null, scope: meta };
  }
  if (norm.type === "symbol") {
    if (!norm.symbol) {
      return { symbols: [], scope: meta, emptyReason: "请指定有效的单个标的代码。" };
    }
    return { symbols: [norm.symbol], scope: meta };
  }
  if (norm.type === "group") {
    if (!norm.groupName) {
      return { symbols: [], scope: meta, emptyReason: "请选择要执行的自选分组。" };
    }
    const groups = readWatchlistGroups(dataDir);
    const matched = groups.find((g) => g.name === norm.groupName);
    if (!matched || matched.symbols.length === 0) {
      return {
        symbols: [],
        scope: meta,
        emptyReason: `分组「${norm.groupName}」不存在或暂无标的。`,
      };
    }
    return { symbols: [...matched.symbols], scope: meta };
  }
  const starred = readStarredSymbols(dataDir);
  const groups = readWatchlistGroups(dataDir);
  const all = sanitizeSymbolList([...starred, ...groups.flatMap((g) => g.symbols)]);
  if (all.length === 0) {
    return { symbols: [], scope: meta, emptyReason: "当前没有任何星标或分组标的。" };
  }
  return { symbols: all, scope: meta };
}

function normalizeTimeLocal(raw, fallback = "07:30") {
  const value = typeof raw === "string" ? raw.trim() : "";
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value) ? value : fallback;
}

function normalizePipelineSchedules(rawPipelines, prevPipelines, topLevel) {
  const source =
    rawPipelines && typeof rawPipelines === "object" && !Array.isArray(rawPipelines)
      ? rawPipelines
      : {};
  const prev =
    prevPipelines && typeof prevPipelines === "object" && !Array.isArray(prevPipelines)
      ? prevPipelines
      : DEFAULT_PIPELINE_SETTINGS;

  const normBase = (key, extra = {}) => {
    const def = DEFAULT_PIPELINE_SETTINGS[key];
    const pPrev = prev[key] || def;
    const pSrc =
      source[key] && typeof source[key] === "object" && !Array.isArray(source[key])
        ? source[key]
        : {};
    const parsedDay = Number(pSrc.weeklyDay);
    return {
      enabled: typeof pSrc.enabled === "boolean" ? pSrc.enabled : Boolean(pPrev.enabled),
      scheduleType: VALID_SCHEDULE_TYPES.has(pSrc.scheduleType)
        ? pSrc.scheduleType
        : pPrev.scheduleType || def.scheduleType,
      timeLocal: normalizeTimeLocal(pSrc.timeLocal, pPrev.timeLocal || def.timeLocal),
      weeklyDay:
        Number.isInteger(parsedDay) && parsedDay >= 0 && parsedDay <= 6
          ? parsedDay
          : pPrev.weeklyDay ?? def.weeklyDay,
      cli: VALID_CLIS.has(pSrc.cli) ? pSrc.cli : pPrev.cli || def.cli,
      model:
        typeof pSrc.model === "string"
          ? pSrc.model.trim() || def.model
          : String(pPrev.model || def.model),
      effort: normalizeEffort(
        typeof pSrc.effort === "string" ? pSrc.effort : pPrev.effort || def.effort,
      ),
      ...extra(pSrc, pPrev, def),
    };
  };

  // Keep earnings_watch aligned if top-level fields were explicitly updated without pipelines.earnings_watch
  const ewExplicit = Boolean(source.earnings_watch);
  const ew = normBase("earnings_watch", () => ({}));
  if (!ewExplicit && topLevel) {
    ew.scheduleType = topLevel.scheduleType;
    ew.timeLocal = topLevel.timeLocal;
    ew.weeklyDay = topLevel.weeklyDay;
    ew.cli = topLevel.cli;
    ew.effort = topLevel.effort;
    if (topLevel.model) ew.model = topLevel.model;
  }

  const ab = normBase("analyst_benchmark", () => ({}));
  const np = normBase("narrative_pulse", (pSrc) => ({
    newsEngine:
      typeof pSrc.newsEngine === "string" && pSrc.newsEngine.trim()
        ? pSrc.newsEngine.trim()
        : "agy_hydrogen",
  }));

  const tdDef = DEFAULT_PIPELINE_SETTINGS.thesis_deduction;
  const tdPrev = prev.thesis_deduction || tdDef;
  const tdSrc =
    source.thesis_deduction &&
    typeof source.thesis_deduction === "object" &&
    !Array.isArray(source.thesis_deduction)
      ? source.thesis_deduction
      : {};
  const td = {
    enabled: typeof tdSrc.enabled === "boolean" ? tdSrc.enabled : Boolean(tdPrev.enabled),
    triggerMode: VALID_TRIGGER_MODES.has(tdSrc.triggerMode)
      ? tdSrc.triggerMode
      : tdPrev.triggerMode || tdDef.triggerMode,
    outputMode: "draft",
    cli: VALID_CLIS.has(tdSrc.cli) ? tdSrc.cli : tdPrev.cli || tdDef.cli,
    model:
      typeof tdSrc.model === "string"
        ? tdSrc.model.trim() || tdDef.model
        : String(tdPrev.model || tdDef.model),
    effort: normalizeEffort(
      typeof tdSrc.effort === "string" ? tdSrc.effort : tdPrev.effort || tdDef.effort,
    ),
    redTeamModel:
      typeof tdSrc.redTeamModel === "string"
        ? tdSrc.redTeamModel.trim() || tdDef.redTeamModel
        : String(tdPrev.redTeamModel || tdDef.redTeamModel),
    redTeamEffort: normalizeEffort(
      typeof tdSrc.redTeamEffort === "string"
        ? tdSrc.redTeamEffort
        : tdPrev.redTeamEffort || tdDef.redTeamEffort,
    ),
  };

  return {
    earnings_watch: ew,
    analyst_benchmark: ab,
    narrative_pulse: np,
    thesis_deduction: td,
  };
}

function normalizeSchedulerSettings(raw = {}, prev = DEFAULT_SCHEDULER_SETTINGS) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const base = prev || DEFAULT_SCHEDULER_SETTINGS;
  const parsedDay = Number(source.weeklyDay);
  const parsedMax = Number(source.maxSymbolsPerRun);
  const topLevel = {
    enabled: typeof source.enabled === "boolean" ? source.enabled : Boolean(base.enabled),
    scheduleType: VALID_SCHEDULE_TYPES.has(source.scheduleType)
      ? source.scheduleType
      : base.scheduleType,
    timeLocal: normalizeTimeLocal(source.timeLocal, base.timeLocal),
    weeklyDay:
      Number.isInteger(parsedDay) && parsedDay >= 0 && parsedDay <= 6 ? parsedDay : base.weeklyDay,
    cli: VALID_CLIS.has(source.cli) ? source.cli : base.cli,
    model: typeof source.model === "string" ? source.model.trim() : String(base.model || ""),
    effort: normalizeEffort(typeof source.effort === "string" ? source.effort : base.effort),
    maxSymbolsPerRun:
      Number.isInteger(parsedMax) && parsedMax >= 1 && parsedMax <= 20
        ? parsedMax
        : base.maxSymbolsPerRun,
    maxConcurrency: normalizeMaxConcurrency(
      source.maxConcurrency,
      normalizeMaxConcurrency(base.maxConcurrency),
    ),
    autoRefreshScreener:
      typeof source.autoRefreshScreener === "boolean"
        ? source.autoRefreshScreener
        : Boolean(base.autoRefreshScreener),
  };
  return {
    ...topLevel,
    scope: normalizeSchedulerScope(source.scope, base.scope),
    pipelines: normalizePipelineSchedules(source.pipelines, base.pipelines, topLevel),
  };
}

function formatLocalSlot(now) {
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  return { slotKey: `${yyyy}-${mm}-${dd} ${hh}:${min}`, hhmm: `${hh}:${min}`, day: now.getDay() };
}

function shouldTriggerAt(settings, now, lastSlotKey) {
  if (!settings || settings.enabled !== true) return false;
  const { slotKey, hhmm, day } = formatLocalSlot(now);
  if (slotKey === lastSlotKey || hhmm !== settings.timeLocal) return false;
  if (settings.scheduleType === "weekdays") return day >= 1 && day <= 5;
  if (settings.scheduleType === "weekly") return day === settings.weeklyDay;
  return true;
}

function sha256File(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return null;
    }
    return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  } catch {
    return null;
  }
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function snapshotUpstreamHashes(dataDir, symbol) {
  const sym = String(symbol || "").trim().toUpperCase();
  if (!dataDir || !sym) return "EMPTY";

  let earningsHash = null;
  const repDir = path.join(dataDir, "earnings", "reports", sym);
  if (fs.existsSync(repDir)) {
    try {
      const files = fs
        .readdirSync(repDir)
        .filter((f) => f.endsWith(".md") && !f.toUpperCase().includes("_THESIS") && !f.toUpperCase().includes("_TTM"))
        .map((f) => {
          const full = path.join(repDir, f);
          return { full, name: f, mtimeMs: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : b.name.localeCompare(a.name)));
      if (files[0]) {
        earningsHash = sha256File(files[0].full);
      }
    } catch {
      earningsHash = null;
    }
  }

  let analystHash = null;
  const analystDir = path.join(dataDir, "earnings", "reports", "analyst");
  if (fs.existsSync(analystDir)) {
    try {
      const symRe = new RegExp(`(?<![A-Z0-9.-])${escapeRegex(sym)}(?![A-Z0-9.-])`);
      const matches = fs
        .readdirSync(analystDir)
        .filter((f) => f.endsWith(".md"))
        .map((f) => path.join(analystDir, f))
        .filter((full) => {
          try {
            return symRe.test(path.basename(full).toUpperCase()) || symRe.test(fs.readFileSync(full, "utf8"));
          } catch {
            return false;
          }
        })
        .map((full) => ({ full, mtimeMs: fs.statSync(full).mtimeMs }))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      if (matches[0]) {
        analystHash = sha256File(matches[0].full);
      }
    } catch {
      analystHash = null;
    }
  }

  let narrativeHash = null;
  const narPath = path.join(dataDir, "research", "narratives", sym, "latest.json");
  if (fs.existsSync(narPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(narPath, "utf8"));
      narrativeHash =
        typeof parsed?.content_sha256 === "string" && parsed.content_sha256.trim()
          ? parsed.content_sha256.trim()
          : sha256File(narPath);
    } catch {
      narrativeHash = sha256File(narPath);
    }
  }

  if (!earningsHash && !analystHash && !narrativeHash) {
    return "EMPTY";
  }
  return `${earningsHash || ""}|${analystHash || ""}|${narrativeHash || ""}`;
}

async function runWithConcurrency(items, concurrency, workerFn, shouldStop = () => false) {
  const queue = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Math.min(concurrency || 1, queue.length || 1));
  let index = 0;

  async function worker() {
    while (!shouldStop()) {
      const nextIdx = index;
      index += 1;
      if (nextIdx >= queue.length) break;
      await workerFn(queue[nextIdx], nextIdx);
    }
  }

  const settled = await Promise.allSettled(Array.from({ length: limit }, () => worker()));
  const rejected = settled.find((item) => item.status === "rejected");
  if (rejected) {
    throw rejected.reason;
  }
}

function buildBundlePreamble(bundlePath) {
  if (!bundlePath) return [];
  return [
    `Pre-fetched Research Bundle: ${bundlePath}`,
    `CRITICAL SPEED RULE: Read "${bundlePath}" FIRST before any shell/Python inspection. It already contains trusted OMDO SEC quarterly/TTM financials, Decimal TTM ratios/FCF, Form 8-K events, Stage 0 Reverse-DCF Implied Bar output, and local artifact paths/SHA256 hashes.`,
    `Do NOT waste turns probing external secret vaults or environment variables for OMDO_API_KEY, reading data/thesis.py source, or writing tests/temp/*.py scripts to recalculate SEC/TTM/Reverse-DCF numbers.`,
    ``,
  ];
}

function buildEarningsAutomationPrompt({
  symbol,
  reason,
  targetPeriod,
  periodEnd,
  dataDir,
  bundlePath = null,
}) {
  return [
    `[Automated Starred Earnings Task]`,
    `Target Symbol: ${symbol}`,
    `Detection Reason: ${reason} (${targetPeriod || "LATEST"}${periodEnd ? `, period_end=${periodEnd}` : ""})`,
    `Data Directory (INVERSION_DATA_DIR): ${dataDir}`,
    ``,
    ...buildBundlePreamble(bundlePath),
    `Instructions:`,
    `1. Strictly follow \`.agents/skills/earnings/SKILL.md\`. Work inside INVERSION_DATA_DIR="${dataDir}".`,
    `2. Fetch the official IR earnings release / transcript via \`.agents/skills/earnings/scripts/fetcher.py\` with SHA256 provenance.`,
    `3. Write the single-quarter earnings report under \`${dataDir}/earnings/reports/${symbol}/\` and matching \`earnings-facts/v1\` JSON under \`${dataDir}/earnings/evidence/<REPORT_ID>/financial-facts.json\` (include \`accession_number\` from the bundle's SEC provenance when available).`,
    `4. Validate report structure and quote provenance:`,
    `   - \`uv run python .agents/skills/earnings/scripts/validate_report.py <report_path>\``,
    `   - \`uv run python data/earnings_context.py ${symbol} ${targetPeriod || "<FISCAL_PERIOD>"} --data-dir "${dataDir}"\`${targetPeriod ? "" : " (replace `<FISCAL_PERIOD>` with e.g. `FY2026Q3`)"}`,
    `   - Note: Electron main process automatically runs SEC \`earnings_fact_check.py --write\` with \`OMDO_API_KEY\` after you finish; do NOT waste turns probing for \`OMDO_API_KEY\` or retrying unauthenticated SEC reconciliation.`,
    `5. Preserve source URLs and timestamps. Never fabricate quotes, transcript Q&A, or unverified SEC numbers.`,
  ].join("\n");
}

function buildAnalystBenchmarkPrompt({ symbol, reason, dataDir, bundlePath = null }) {
  return [
    `[Automated Analyst Benchmark Task]`,
    `Target Symbol: ${symbol}`,
    `Detection Reason: ${reason || "REFRESH_BENCHMARK"}`,
    `Data Directory (INVERSION_DATA_DIR): ${dataDir}`,
    ``,
    ...buildBundlePreamble(bundlePath),
    `Instructions:`,
    `1. Strictly follow \`.agents/skills/analyst/SKILL.md\`. Work inside INVERSION_DATA_DIR="${dataDir}".`,
    `2. Run \`uv run python .agents/skills/analyst/scripts/analyze_metrics.py\` for ${symbol} and its relevant peer cohort (Big Tech v2 or SaaS v6) with \`--data-dir "${dataDir}"\`; it automatically reuses pre-fetched \`${dataDir}/research/cache/*_bundle.json\` offline without requiring \`OMDO_API_KEY\`.`,
    `3. Write any \`--json -o\` / \`--comparison-output\` scratch files strictly under \`${dataDir}/research/.tmp/\` (NEVER write files into \`tests/temp/\`).`,
    `4. Combine SEC TTM / BYOK valuation with source-linked earnings summaries under \`${dataDir}/earnings/summaries/\` to update the peer comparison report under \`${dataDir}/earnings/reports/analyst/\`.`,
    `5. Preserve source timestamps and explicitly flag any MISSING/TRANSIENT_FAILURE provider states.`,
  ].join("\n");
}

function buildNarrativePulsePrompt({ symbol, reason, dataDir, bundlePath = null }) {
  return [
    `[Automated Narrative Pulse Task · Agy Hydrogen Web Search]`,
    `Target Symbol: ${symbol}`,
    `Detection Reason: ${reason || "WEEKLY_NARRATIVE_PULSE"}`,
    `Data Directory (INVERSION_DATA_DIR): ${dataDir}`,
    `Collector Engine: agy (model: gemini-4-hydrogen, web search enabled — do NOT depend on OMDO news clustering)`,
    ...(bundlePath ? [`Pre-fetched Events Reference: read \`sec_events_8k\` inside "${bundlePath}" instead of probing for OMDO_API_KEY.`] : []),
    ``,
    `Instructions:`,
    `1. Use web search (via Agy Gemini 4 Hydrogen) to gather this week's dominant bull and bear market narratives, product/regulatory headlines, and consensus sentiment for ${symbol}.`,
    `2. Check OMDO Form 8-K events and 13F institutional holder changes if available in the bundle (do not probe external secret vaults or environment variables for API keys).`,
    `3. Write a \`narrative/v1\` JSON document (with \`isolation_tag: "consensus_narrative"\`, \`allowed_stages: [2, 4, 5]\`, and \`collector.model: "gemini-4-hydrogen"\`) and save it via:`,
    `   \`uv run python data/narrative.py save <tmp_narrative.json> --data-dir "${dataDir}"\``,
    `4. Validate the saved output via \`uv run python data/narrative.py validate "${dataDir}/research/narratives/${symbol}/latest.json"\`.`,
    `5. Never mix consensus narratives into Stage 0-1 primary fact files.`,
  ].join("\n");
}

function buildThesisDeductionDraftPrompt({
  symbol,
  reason,
  targetPeriod,
  redTeamModel,
  dataDir,
  bundlePath = null,
}) {
  return [
    `[Automated Stage 0-5 Thesis Deduction · DRAFT MODE]`,
    `Target Symbol: ${symbol}`,
    `Target Period: ${targetPeriod || "LATEST"}`,
    `Trigger Reason: ${reason || "UPSTREAM_BASES_UPDATED"}`,
    `Data Directory (INVERSION_DATA_DIR): ${dataDir}`,
    ``,
    ...buildBundlePreamble(bundlePath),
    `CRITICAL INVARIANTS:`,
    `- Save output ONLY as a DRAFT (\`--draft\`). NEVER overwrite published \`latest.json\` directly.`,
    `- Stage 0-1 Information Isolation: use \`stage0_reverse_dcf\` and \`omdo_snapshot\` from the pre-fetched bundle directly when \`stage0_reverse_dcf.status === "OK"\` (do NOT read \`data/reverse_expectations.py\` source or re-solve Reverse-DCF via inline Python unless \`stage0_reverse_dcf.status !== "OK"\`), alongside primary SEC facts, transcripts, and analyst quantitative tables. DO NOT read \`research/narratives/${symbol}/latest.json\` until Stage 2.`,
    `- Stage 2 Variant Perception Gate: contrast \`research/narratives/${symbol}/latest.json\` against Stage 1 reality; output \`NO_EDGE\` if no concrete mismatch exists.`,
    `- Stage 3 Isolated Red-Team Subagent: invoke an isolated subagent (model: \`${redTeamModel || "gemini-4-neon"}\`) to perform a 24-month pre-mortem and produce quantitative \`kill_switches\` (reject generic macro/competition cliches).`,
    `- Stage 4-5 Validation & Save (use the canonical \`thesis-contract/v3\` and \`logic-chain/v1\` JSON skeletons in \`.agents/skills/thesis/SKILL.md\` directly; do NOT read other symbols' \`draft.json\` files to copy schemas; ALWAYS populate \`implied_expectations.valuation_verdict\` and finite \`fair_price_band_usd\` when determinable; write scratch JSON files under \`${dataDir}/research/.tmp/\`, creating it if needed, NEVER \`tests/temp/\`):`,
    `  1. Validate & save \`thesis-contract/v3\` draft (use \`--auto-lineage\` so SHA256 hashes populate automatically): \`uv run python data/thesis.py save "${dataDir}/research/.tmp/${symbol}_thesis_v3.json" --draft --auto-lineage --data-dir "${dataDir}"\``,
    `  2. Validate & save \`logic-chain/v1\` draft: \`uv run python data/logic_chain.py save "${dataDir}/research/.tmp/${symbol}_logic_chain.json" --draft --data-dir "${dataDir}"\``,
  ].join("\n");
}

function selectCandidatesWithSmartSkip({
  dueItems,
  upToDateItems,
  skippedItems = [],
  smartSkip,
  maxSymbolsPerRun,
  record,
  pipeline = null,
  onLog = () => {},
}) {
  const safeDue = Array.isArray(dueItems) ? dueItems : [];
  const safeUpToDate = Array.isArray(upToDateItems) ? upToDateItems : [];
  const safeSkipped = Array.isArray(skippedItems) ? skippedItems : [];

  if (safeSkipped.length > 0) {
    if (!Array.isArray(record.skippedEtfSymbols)) {
      record.skippedEtfSymbols = [];
    }
    for (const s of safeSkipped) {
      const cleanSym = typeof s?.symbol === "string" ? s.symbol.trim().toUpperCase() : "";
      if (!cleanSym) continue;
      const isEtfSkip = s.reason === "ETF_NOT_APPLICABLE" || s.state === "SKIPPED_ETF";
      if (isEtfSkip && !record.skippedEtfSymbols.includes(cleanSym)) {
        record.skippedEtfSymbols.push(cleanSym);
      }
      onLog({
        level: "skip",
        pipeline,
        symbol: cleanSym,
        message: isEtfSkip
          ? `跳过 ETF 标的 ${cleanSym}（ETF 不适用个股投研流水线）`
          : `跳过 ${cleanSym}${s.reason ? `（${s.reason}）` : ""}`,
        detail: s.reason || (isEtfSkip ? "ETF_NOT_APPLICABLE" : null),
      });
    }
  }

  if (smartSkip) {
    for (const u of safeUpToDate) {
      if (!u?.symbol) continue;
      if (!record.upToDateSymbols.includes(u.symbol)) {
        record.upToDateSymbols.push(u.symbol);
      }
      onLog({
        level: "skip",
        pipeline,
        symbol: u.symbol,
        message: `智能跳过 ${u.symbol}（已有最新数据），继续执行下一个`,
        detail: u.reason || null,
      });
    }
  }

  const dueSymbolSet = new Set(safeDue.map((d) => d.symbol));
  const forcedItems = !smartSkip
    ? safeUpToDate
        .filter((u) => u?.symbol && !dueSymbolSet.has(u.symbol))
        .map((u) => ({ ...u, reason: "MANUAL_FORCE_RERUN" }))
    : [];

  if (!smartSkip && forcedItems.length > 0) {
    for (const u of forcedItems) {
      onLog({
        level: "info",
        pipeline,
        symbol: u.symbol,
        message: `强制重跑 ${u.symbol}（已关闭智能跳过）`,
      });
    }
  }

  const candidates = [...safeDue, ...forcedItems];
  const targetItems = candidates.slice(0, maxSymbolsPerRun);

  for (const d of candidates) {
    if (d?.symbol && !record.dueSymbols.includes(d.symbol)) {
      record.dueSymbols.push(d.symbol);
    }
  }

  if (candidates.length > targetItems.length) {
    for (const skipped of candidates.slice(maxSymbolsPerRun)) {
      if (skipped?.symbol && !record.skippedSymbols.includes(skipped.symbol)) {
        record.skippedSymbols.push(skipped.symbol);
      }
      onLog({
        level: "warn",
        pipeline,
        symbol: skipped?.symbol || null,
        message: `超出单次上限 (${maxSymbolsPerRun})，暂延后 ${skipped?.symbol || ""}`,
      });
    }
  }

  return targetItems;
}

function buildPipelinePrompt({
  pipeline,
  symbol,
  item,
  pipeCfg = {},
  dataDir,
  bundlePath = null,
}) {
  if (pipeline === "analyst_benchmark") {
    return buildAnalystBenchmarkPrompt({ symbol, reason: item?.reason, dataDir, bundlePath });
  }
  if (pipeline === "narrative_pulse") {
    return buildNarrativePulsePrompt({ symbol, reason: item?.reason, dataDir, bundlePath });
  }
  if (pipeline === "thesis_deduction") {
    return buildThesisDeductionDraftPrompt({
      symbol,
      reason: item?.reason,
      targetPeriod: item?.target_period,
      redTeamModel: pipeCfg.redTeamModel || "gemini-4-neon",
      dataDir,
      bundlePath,
    });
  }
  return buildEarningsAutomationPrompt({
    symbol,
    reason: item?.reason,
    targetPeriod: item?.target_period,
    periodEnd: item?.period_end,
    dataDir,
    bundlePath,
  });
}

module.exports = {
  DEFAULT_MAX_CONCURRENCY,
  DEFAULT_PIPELINE_SETTINGS,
  DEFAULT_SCHEDULER_SCOPE,
  DEFAULT_SCHEDULER_SETTINGS,
  DEFAULT_WATCHLIST_GROUPS,
  MAX_MAX_CONCURRENCY,
  MIN_MAX_CONCURRENCY,
  PIPELINE_ORDER,
  buildAnalystBenchmarkPrompt,
  buildEarningsAutomationPrompt,
  buildNarrativePulsePrompt,
  buildPipelinePrompt,
  buildThesisDeductionDraftPrompt,
  formatLocalSlot,
  formatScopeLabel,
  normalizeMaxConcurrency,
  normalizePipelineSchedules,
  normalizeSchedulerScope,
  normalizeSchedulerSettings,
  normalizeTimeLocal,
  readStarredSymbols,
  readWatchlistGroups,
  resolveScopeSymbols,
  runWithConcurrency,
  sanitizeSymbolList,
  selectCandidatesWithSmartSkip,
  shouldTriggerAt,
  snapshotUpstreamHashes,
};
