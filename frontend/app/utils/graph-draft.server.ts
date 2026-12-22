import fs from "node:fs/promises";
import path from "node:path";
import type { DraftDiffSummaryView, TierLevel } from "~/components/graph/types";
import {
  computeDraftDiff,
  parseLogicChain,
  parseThesisContract,
} from "~/utils/graph-parsers.server";
import { getResearchLogicChainsDir, getResearchThesesDir } from "~/utils/paths.server";

const SAFE_SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;
const SAFE_PERIOD_RE = /^[A-Za-z0-9_-]{1,32}$/;

export function isValidGraphSymbol(raw: string | null | undefined): string | null {
  const clean = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (!clean || clean.includes("..") || !SAFE_SYMBOL_RE.test(clean)) return null;
  return clean;
}

export function isValidFiscalPeriod(raw: unknown): raw is string {
  return typeof raw === "string" && SAFE_PERIOD_RE.test(raw.trim());
}

async function resolveContainedDir(baseDir: string, symbol: string): Promise<string> {
  const clean = isValidGraphSymbol(symbol);
  if (!clean) {
    throw new Error(`Invalid symbol: ${symbol}`);
  }
  const resolvedBase = path.resolve(baseDir);
  await fs.mkdir(resolvedBase, { recursive: true });
  const realBase = await fs.realpath(resolvedBase);
  const candidate = path.resolve(realBase, clean);
  if (!candidate.startsWith(realBase + path.sep)) {
    throw new Error("Unsafe symbol directory");
  }
  const stat = await fs.lstat(candidate).catch(() => null);
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error("Symlink or non-directory symbol path rejected");
    }
    const realTarget = await fs.realpath(candidate);
    if (!realTarget.startsWith(realBase + path.sep)) {
      throw new Error("Symlink escaped research root");
    }
  }
  return candidate;
}

async function resolveContainedFile(dirPath: string, filename: string): Promise<string> {
  const safeName = path.basename(filename);
  if (safeName !== filename || safeName.includes("..")) {
    throw new Error(`Unsafe filename: ${filename}`);
  }
  const realDir = await fs.realpath(dirPath);
  const target = path.resolve(realDir, safeName);
  if (!target.startsWith(realDir + path.sep)) {
    throw new Error("Unsafe file path");
  }
  const stat = await fs.lstat(target).catch(() => null);
  if (stat) {
    if (stat.isSymbolicLink()) {
      throw new Error("Symlink file rejected");
    }
    const realTarget = await fs.realpath(target);
    if (!realTarget.startsWith(realDir + path.sep)) {
      throw new Error("File symlink escaped directory");
    }
  }
  return target;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readJsonFileSafe(filePath: string): Promise<unknown | null> {
  try {
    const text = await fs.readFile(filePath, "utf-8");
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export interface PendingGraphDraftItem {
  symbol: string;
  companyName: string;
  fiscalPeriod: string;
  asOfDate: string;
  compiledAtUtc: string | null;
  schemaVersion: "v2" | "v3" | "unknown";
  compositeTier: TierLevel | null;
  badge: string;
  oneLiner: string;
  variantStatus: "edge" | "no_edge" | null;
  hasPublished: boolean;
  hasLogicChainDraft: boolean;
  diff: DraftDiffSummaryView | null;
  canPromote: boolean;
  validationError: string | null;
}

export interface BatchPromoteResult {
  ok: boolean;
  partial: boolean;
  promoted: Array<{ symbol: string; promotedPeriod?: string }>;
  failed: Array<{ symbol: string; error: string }>;
  error?: string;
}

const QUANT_COMPARATOR_RE = /\d|[<>≤≥%]/;

async function atomicWriteUtf8(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, content, "utf-8");
  try {
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}

export function validateLogicChainForPromotion(raw: unknown): {
  valid: boolean;
  error?: string;
} {
  if (!isRecord(raw) || raw.schema_version !== "logic-chain/v1") {
    return { valid: false, error: "逻辑链草稿 schema_version 必须为 logic-chain/v1" };
  }
  const parsed = parseLogicChain(raw);
  if (!parsed || parsed.nodes.length === 0) {
    return { valid: false, error: "逻辑链草稿缺少有效节点 (nodes)" };
  }
  if (!parsed.nodes.some((n) => n.column === "leading_signal")) {
    return { valid: false, error: "逻辑链草稿至少需要包含一条 leading_signal 可观测先行指标节点" };
  }
  const nodeSet = new Set(parsed.nodes.map((n) => n.id));
  for (const edge of parsed.edges) {
    if (!nodeSet.has(edge.source) || !nodeSet.has(edge.target) || edge.source === edge.target) {
      return {
        valid: false,
        error: `逻辑链边 (${edge.source} -> ${edge.target}) 引用无效节点或存在自环`,
      };
    }
  }
  return { valid: true };
}

export function validateDraftForPromotion(raw: unknown): {
  valid: boolean;
  fiscalPeriod?: string;
  error?: string;
} {
  if (!isRecord(raw)) {
    return { valid: false, error: "未找到待发布草稿 (draft.json)" };
  }
  const fiscalPeriod = raw.fiscal_period;
  const overall = isRecord(raw.overall_summary) ? raw.overall_summary : null;
  if (
    !isValidFiscalPeriod(fiscalPeriod) ||
    !overall ||
    !Array.isArray(raw.theses) ||
    raw.theses.length === 0
  ) {
    return { valid: false, error: "草稿 JSON 未通过结构或财季格式校验" };
  }

  for (const pillar of raw.theses) {
    if (!isRecord(pillar)) {
      return { valid: false, error: "草稿支柱 (theses) 结构不合法" };
    }
    if (pillar.tier === "S") {
      const bm = isRecord(pillar.business_metrics) ? pillar.business_metrics : null;
      const revShare = typeof bm?.revenue_share_pct === "number" ? bm.revenue_share_pct : NaN;
      if (!Number.isFinite(revShare) || revShare < 10) {
        return {
          valid: false,
          error: "营收占比低于 10% 的支柱不得评为 S 级",
        };
      }
    }
  }

  if (raw.schema_version === "v3") {
    const vp = isRecord(raw.variant_perception) ? raw.variant_perception : null;
    const ks = Array.isArray(raw.kill_switches) ? raw.kill_switches : [];
    if (!vp || ks.length === 0) {
      return {
        valid: false,
        error: "v3 草稿晋升发布前必须包含 variant_perception 与至少一条定量 kill_switch",
      };
    }
    if (
      vp.status === "edge" &&
      (typeof vp.mismatch_mechanism !== "string" || !vp.mismatch_mechanism.trim())
    ) {
      return {
        valid: false,
        error: "variant_perception 为 edge 时必须填写非空的 mismatch_mechanism",
      };
    }
    for (const item of ks) {
      const threshold = isRecord(item) && typeof item.threshold === "string" ? item.threshold : "";
      if (!QUANT_COMPARATOR_RE.test(threshold)) {
        return {
          valid: false,
          error: "每条 kill_switch 的 threshold 必须包含定量数字或比较符（拒绝空泛套话）",
        };
      }
    }
  }
  return { valid: true, fiscalPeriod: fiscalPeriod.trim() };
}

export async function promoteGraphDraft(
  symbol: string,
): Promise<{ ok: boolean; symbol: string; promotedPeriod?: string; error?: string }> {
  const clean = isValidGraphSymbol(symbol);
  if (!clean) return { ok: false, symbol, error: "标的代码不合法" };

  let symThesisDir: string;
  let draftPath: string;
  try {
    symThesisDir = await resolveContainedDir(getResearchThesesDir(), clean);
    draftPath = await resolveContainedFile(symThesisDir, "draft.json");
  } catch (err) {
    return {
      ok: false,
      symbol: clean,
      error: err instanceof Error ? err.message : "非法路径",
    };
  }

  const raw = await readJsonFileSafe(draftPath);
  const validation = validateDraftForPromotion(raw);
  if (!validation.valid || !isRecord(raw) || !validation.fiscalPeriod) {
    return { ok: false, symbol: clean, error: validation.error ?? "草稿校验失败" };
  }
  const fiscalPeriod = validation.fiscalPeriod;

  // Validate companion draft logic chain before mutating any published files
  let symChainDir: string | null = null;
  let chainDraftPath: string | null = null;
  let chainRawToPromote: Record<string, unknown> | null = null;
  try {
    const candidateChainDir = await resolveContainedDir(getResearchLogicChainsDir(), clean);
    const chainDirStat = await fs.lstat(candidateChainDir).catch(() => null);
    if (chainDirStat && chainDirStat.isDirectory()) {
      symChainDir = candidateChainDir;
      const candDraftPath = await resolveContainedFile(candidateChainDir, "draft.json");
      const chainStat = await fs.lstat(candDraftPath).catch(() => null);
      if (chainStat && chainStat.isFile()) {
        chainDraftPath = candDraftPath;
        const chainRaw = await readJsonFileSafe(candDraftPath);
        const chainValidation = validateLogicChainForPromotion(chainRaw);
        if (!chainValidation.valid || !isRecord(chainRaw)) {
          return {
            ok: false,
            symbol: clean,
            error: chainValidation.error ?? "逻辑链草稿校验未通过",
          };
        }
        chainRawToPromote = chainRaw;
      }
    }
  } catch (err) {
    return {
      ok: false,
      symbol: clean,
      error: err instanceof Error ? err.message : "逻辑链草稿路径校验失败",
    };
  }

  try {
    const periodFile = await resolveContainedFile(symThesisDir, `${clean}_${fiscalPeriod}.json`);
    const latestFile = await resolveContainedFile(symThesisDir, "latest.json");
    const historyPath = await resolveContainedFile(symThesisDir, "history.json");

    const publishedObj: Record<string, unknown> = { ...raw, symbol: clean, status: "published" };
    const serialized = `${JSON.stringify(publishedObj, null, 2)}\n`;
    await atomicWriteUtf8(periodFile, serialized);
    await atomicWriteUtf8(latestFile, serialized);

    const entries: Array<Record<string, unknown>> = [];
    const dirFiles = await fs.readdir(symThesisDir).catch(() => []);
    for (const name of dirFiles.sort()) {
      if (!name.startsWith(`${clean}_`) || !name.endsWith(".json")) continue;
      const itemPath = await resolveContainedFile(symThesisDir, name).catch(() => null);
      if (!itemPath) continue;
      const item = await readJsonFileSafe(itemPath);
      if (!isRecord(item)) continue;
      const summary = isRecord(item.overall_summary) ? item.overall_summary : {};
      const theses = Array.isArray(item.theses) ? item.theses.filter(isRecord) : [];
      entries.push({
        fiscal_period: item.fiscal_period,
        as_of_date: item.as_of_date,
        composite_tier: summary.composite_tier,
        composite_trend: summary.composite_trend,
        badge: summary.badge,
        one_liner: summary.one_liner,
        theses_summary: theses.map((t) => {
          const bm = isRecord(t.business_metrics) ? t.business_metrics : {};
          return {
            id: t.id,
            name: t.name,
            thesis_key: t.thesis_key,
            tier: t.tier,
            trend: t.trend,
            revenue_share_pct: bm.revenue_share_pct,
            expected_growth_pct: bm.expected_growth_pct,
            growth_contribution_pct: bm.growth_contribution_pct,
            tier_history_path: t.tier_history_path,
          };
        }),
      });
    }
    entries.sort((a, b) =>
      `${typeof a.as_of_date === "string" ? a.as_of_date : ""}_${typeof a.fiscal_period === "string" ? a.fiscal_period : ""}`.localeCompare(
        `${typeof b.as_of_date === "string" ? b.as_of_date : ""}_${typeof b.fiscal_period === "string" ? b.fiscal_period : ""}`,
      ),
    );
    await atomicWriteUtf8(historyPath, `${JSON.stringify(entries, null, 2)}\n`);
    await fs.unlink(draftPath).catch(() => undefined);

    if (symChainDir && chainDraftPath && chainRawToPromote) {
      const chainPeriod = isValidFiscalPeriod(chainRawToPromote.fiscal_period)
        ? chainRawToPromote.fiscal_period.trim()
        : fiscalPeriod;
      const chainPublished = { ...chainRawToPromote, symbol: clean, status: "published" };
      const chainSer = `${JSON.stringify(chainPublished, null, 2)}\n`;
      const chainPeriodFile = await resolveContainedFile(
        symChainDir,
        `${clean}_${chainPeriod}.json`,
      );
      const chainLatestFile = await resolveContainedFile(symChainDir, "latest.json");
      await atomicWriteUtf8(chainPeriodFile, chainSer);
      await atomicWriteUtf8(chainLatestFile, chainSer);
      await fs.unlink(chainDraftPath).catch(() => undefined);
    }

    return { ok: true, symbol: clean, promotedPeriod: fiscalPeriod };
  } catch (err) {
    return {
      ok: false,
      symbol: clean,
      error: err instanceof Error ? err.message : "发布草稿失败",
    };
  }
}

export async function discardGraphDraft(
  symbol: string,
): Promise<{ ok: boolean; symbol: string; error?: string }> {
  const clean = isValidGraphSymbol(symbol);
  if (!clean) return { ok: false, symbol, error: "标的代码不合法" };

  try {
    const symThesisDir = await resolveContainedDir(getResearchThesesDir(), clean);
    const thesisDraft = await resolveContainedFile(symThesisDir, "draft.json");
    await fs.unlink(thesisDraft).catch(() => undefined);

    const symChainDir = await resolveContainedDir(getResearchLogicChainsDir(), clean);
    const chainDraft = await resolveContainedFile(symChainDir, "draft.json");
    await fs.unlink(chainDraft).catch(() => undefined);
    return { ok: true, symbol: clean };
  } catch (err) {
    return {
      ok: false,
      symbol: clean,
      error: err instanceof Error ? err.message : "放弃草稿失败",
    };
  }
}

export async function listPendingGraphDrafts(): Promise<PendingGraphDraftItem[]> {
  const thesesRoot = getResearchThesesDir();
  let entries: Array<{ name: string; isDirectory: () => boolean }>;
  try {
    entries = await fs.readdir(thesesRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const logicChainsRoot = getResearchLogicChainsDir();
  const items: PendingGraphDraftItem[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const clean = isValidGraphSymbol(entry.name);
    if (!clean) continue;

    let symThesisDir: string;
    let draftPath: string;
    try {
      symThesisDir = await resolveContainedDir(thesesRoot, clean);
      draftPath = await resolveContainedFile(symThesisDir, "draft.json");
    } catch {
      continue;
    }

    const draftStat = await fs.lstat(draftPath).catch(() => null);
    if (!draftStat || !draftStat.isFile()) continue;

    let rawDraft: unknown = null;
    let parseFailed = false;
    try {
      const text = await fs.readFile(draftPath, "utf-8");
      rawDraft = JSON.parse(text) as unknown;
    } catch {
      parseFailed = true;
    }

    const latestPath = await resolveContainedFile(symThesisDir, "latest.json").catch(() => null);
    const rawPublished = latestPath ? await readJsonFileSafe(latestPath) : null;
    const publishedView = parseThesisContract(rawPublished);
    const draftView = parseThesisContract(rawDraft);

    let hasLogicChainDraft = false;
    let chainValidation: { valid: boolean; error?: string } = { valid: true };
    try {
      const symChainDir = await resolveContainedDir(logicChainsRoot, clean);
      const chainDraftPath = await resolveContainedFile(symChainDir, "draft.json");
      const chainStat = await fs.lstat(chainDraftPath).catch(() => null);
      if (chainStat && chainStat.isFile()) {
        hasLogicChainDraft = true;
        const rawChain = await readJsonFileSafe(chainDraftPath);
        chainValidation = validateLogicChainForPromotion(rawChain);
      }
    } catch {
      hasLogicChainDraft = false;
    }

    const validation = parseFailed
      ? { valid: false, error: "草稿 JSON 解析失败" }
      : validateDraftForPromotion(rawDraft);
    const combinedValid = validation.valid && chainValidation.valid && Boolean(draftView);
    const combinedError = !validation.valid
      ? (validation.error ?? "草稿校验未通过")
      : !chainValidation.valid
        ? (chainValidation.error ?? "逻辑链草稿校验未通过")
        : !draftView
          ? "草稿结构解析失败"
          : null;

    const rawSchema = isRecord(rawDraft) ? rawDraft.schema_version : null;
    const schemaVersion: "v2" | "v3" | "unknown" =
      rawSchema === "v3" ? "v3" : rawSchema === "v2" ? "v2" : "unknown";

    const rawPeriod =
      isRecord(rawDraft) && typeof rawDraft.fiscal_period === "string"
        ? rawDraft.fiscal_period
        : "UNKNOWN";

    items.push({
      symbol: clean,
      companyName: draftView?.companyName ?? publishedView?.companyName ?? clean,
      fiscalPeriod: draftView?.fiscalPeriod ?? rawPeriod,
      asOfDate: draftView?.asOfDate ?? draftStat.mtime.toISOString().slice(0, 10),
      compiledAtUtc: draftView?.lineage?.compiledAtUtc ?? draftStat.mtime.toISOString(),
      schemaVersion,
      compositeTier: draftView?.compositeTier ?? null,
      badge: draftView?.badge ?? (combinedValid ? "待审草稿" : "校验异常"),
      oneLiner: draftView?.oneLiner ?? "",
      variantStatus: draftView?.variantPerception?.status ?? null,
      hasPublished: Boolean(publishedView),
      hasLogicChainDraft,
      diff: computeDraftDiff(publishedView, draftView),
      canPromote: combinedValid,
      validationError: combinedError,
    });
  }

  items.sort((a, b) => {
    const timeCmp = (b.compiledAtUtc ?? "").localeCompare(a.compiledAtUtc ?? "");
    return timeCmp !== 0 ? timeCmp : a.symbol.localeCompare(b.symbol);
  });
  return items;
}

export async function promoteGraphDraftsBatch(symbols: string[]): Promise<BatchPromoteResult> {
  const cleaned = Array.from(
    new Set(symbols.map((s) => isValidGraphSymbol(s)).filter((s): s is string => s !== null)),
  ).slice(0, 100);

  if (cleaned.length === 0) {
    return {
      ok: false,
      partial: false,
      promoted: [],
      failed: [],
      error: "请选择至少一份有效的待发布草稿",
    };
  }

  const promoted: Array<{ symbol: string; promotedPeriod?: string }> = [];
  const failed: Array<{ symbol: string; error: string }> = [];

  for (const sym of cleaned) {
    const res = await promoteGraphDraft(sym);
    if (res.ok) {
      promoted.push({ symbol: sym, promotedPeriod: res.promotedPeriod });
    } else {
      failed.push({ symbol: sym, error: res.error ?? "发布失败" });
    }
  }

  const ok = promoted.length > 0 && failed.length === 0;
  const partial = promoted.length > 0 && failed.length > 0;
  return {
    ok,
    partial,
    promoted,
    failed,
    ...(failed.length > 0 && promoted.length === 0
      ? { error: failed[0]?.error ?? "批量发布失败" }
      : {}),
  };
}
