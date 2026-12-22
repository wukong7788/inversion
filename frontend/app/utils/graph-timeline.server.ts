import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  EarningsCallClaimView,
  EarningsSummaryView,
  NarrativeView,
  PriceBarPoint,
  SecVerificationStatus,
  ThesisContractView,
  TimelineEventMarker,
} from "~/components/graph/types";
import { getDataDir, getEarningsEvidenceDir, getEarningsSummariesDir } from "~/utils/paths.server";
import { isValidGraphSymbol } from "~/utils/graph-draft.server";
import type { ReportMeta } from "~/utils/reports.server";
import {
  asFiniteNumber,
  asNullableNumber,
  asNullableString,
  asString,
  isRecord,
} from "./graph-parsers.server";

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const MAX_FORWARD_BAR_SNAP_DAYS = 4;

function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export async function readJsonUnknown(filePath: string): Promise<unknown | null> {
  try {
    const text = await fs.readFile(filePath, "utf-8");
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function sha256File(filePath: string): Promise<string | null> {
  try {
    const buf = await fs.readFile(filePath);
    return crypto.createHash("sha256").update(buf).digest("hex");
  } catch {
    return null;
  }
}

async function verifyTranscriptSha256(
  sourcePath: string,
  expectedSha256: string,
): Promise<boolean> {
  if (!sourcePath || !SHA256_HEX_RE.test(expectedSha256)) return false;
  const transcriptsRoot = path.resolve(getDataDir(), "earnings", "transcripts");
  const candidate = path.resolve(getDataDir(), sourcePath);
  if (!candidate.startsWith(transcriptsRoot + path.sep)) return false;
  const actual = await sha256File(candidate);
  return actual !== null && actual.toLowerCase() === expectedSha256.toLowerCase();
}

export async function loadEarningsSummaries(symbol: string): Promise<EarningsSummaryView[]> {
  const dir = path.join(getEarningsSummariesDir(), symbol);
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out: EarningsSummaryView[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const raw = await readJsonUnknown(path.join(dir, entry.name));
      if (!isRecord(raw) || !Array.isArray(raw.claims)) continue;
      const claims: EarningsCallClaimView[] = raw.claims.filter(isRecord).map((c) => ({
        id: asNullableString(c.id),
        locator:
          typeof c.locator === "string" || typeof c.locator === "number" ? String(c.locator) : null,
        summary: asString(c.summary),
        quote: asString(c.quote),
      }));
      const sourcePath = asString(raw.source_path);
      const sourceSha256 = asString(raw.source_sha256);
      const sha256Verified = await verifyTranscriptSha256(sourcePath, sourceSha256);
      out.push({
        symbol: asString(raw.symbol, symbol),
        fiscalPeriod: asString(raw.fiscal_period),
        sourceKind: asString(raw.source_kind, "transcript"),
        sourcePath,
        sourceSha256,
        sha256Verified,
        claims,
      });
    }
    out.sort((a, b) => b.fiscalPeriod.localeCompare(a.fiscalPeriod));
    return out;
  } catch {
    return [];
  }
}

export async function loadPriceBarsForSymbol(symbol: string): Promise<PriceBarPoint[]> {
  const normalized = isValidGraphSymbol(symbol);
  if (!normalized) return [];
  const filePath = path.join(getDataDir(), "screener", "bars", `${normalized}.json`);
  const raw = await readJsonUnknown(filePath);
  if (!raw) return [];
  const rows = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.bars)
      ? raw.bars
      : null;
  if (!rows) return [];
  const byDate = new Map<string, PriceBarPoint>();
  for (const r of rows) {
    if (!isRecord(r)) continue;
    const date = asString(r.date).slice(0, 10);
    if (!isValidIsoDate(date)) continue;
    const open = asNullableNumber(r.open);
    const high = asNullableNumber(r.high);
    const low = asNullableNumber(r.low);
    const close = asNullableNumber(r.close);
    if (
      open !== null &&
      high !== null &&
      low !== null &&
      close !== null &&
      open > 0 &&
      high > 0 &&
      low > 0 &&
      close > 0 &&
      low <= Math.min(open, close) &&
      high >= Math.max(open, close)
    ) {
      byDate.set(date, { date, open, high, low, close });
    }
  }
  return byDate.size > 0
    ? Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date))
    : [];
}

function matchesTargetMetadata(
  record: Record<string, unknown>,
  symbol: string,
  targetPeriod: string | null,
): boolean {
  const recSym = asNullableString(record.symbol);
  if (recSym && recSym.toUpperCase() !== symbol.toUpperCase()) {
    return false;
  }
  if (targetPeriod) {
    const recPeriod = asNullableString(record.fiscal_period);
    if (recPeriod && recPeriod.toUpperCase() !== targetPeriod.toUpperCase()) {
      return false;
    }
  }
  return true;
}

function isFailedReconciliation(
  record: unknown,
  symbol: string,
  targetPeriod: string | null,
): boolean {
  if (!isRecord(record) || !matchesTargetMetadata(record, symbol, targetPeriod)) return false;
  return record.status === "failed" || asFiniteNumber(record.mismatched, 0) > 0;
}

function isPassedReconciliation(
  record: unknown,
  symbol: string,
  targetPeriod: string | null,
): boolean {
  if (!isRecord(record) || !matchesTargetMetadata(record, symbol, targetPeriod)) return false;
  return (
    record.status === "passed" &&
    asFiniteNumber(record.mismatched, -1) === 0 &&
    asFiniteNumber(record.not_checked, 0) === 0 &&
    asFiniteNumber(record.checked, 0) > 0
  );
}

export async function getSecVerificationStatus(
  symbol: string,
  targetPeriod: string | null = null,
): Promise<SecVerificationStatus> {
  const evidenceRoot = getEarningsEvidenceDir();
  const upperSym = symbol.toUpperCase();
  const upperPeriod = targetPeriod ? targetPeriod.toUpperCase() : null;
  let foundPassed = false;
  let foundExtracted = false;

  try {
    const dirEntries = (await fs.readdir(evidenceRoot, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && e.name.toUpperCase().startsWith(`${upperSym}_`))
      .sort((a, b) => b.name.localeCompare(a.name));

    const candidates: Array<{
      name: string;
      folder: string;
      facts: unknown;
    }> = [];

    for (const entry of dirEntries) {
      const folder = path.join(evidenceRoot, entry.name);
      const facts = await readJsonUnknown(path.join(folder, "financial-facts.json"));
      if (upperPeriod) {
        const expectedDir = `${upperSym}_${upperPeriod}`;
        const factsPeriod = isRecord(facts)
          ? asNullableString(facts.fiscal_period)?.toUpperCase()
          : null;
        if (entry.name.toUpperCase() !== expectedDir && factsPeriod !== upperPeriod) {
          continue;
        }
      }
      candidates.push({ name: entry.name, folder, facts });
      if (!upperPeriod) {
        // Without an explicit target period, inspect only the latest evidence directory.
        break;
      }
    }

    for (const item of candidates) {
      const [factCheck, recon] = await Promise.all([
        readJsonUnknown(path.join(item.folder, "fact-check.json")),
        readJsonUnknown(path.join(item.folder, "reconciliation.json")),
      ]);
      const embeddedVer = isRecord(item.facts) ? item.facts.verification : null;

      if (
        isFailedReconciliation(factCheck, upperSym, upperPeriod) ||
        isFailedReconciliation(recon, upperSym, upperPeriod) ||
        isFailedReconciliation(embeddedVer, upperSym, upperPeriod)
      ) {
        return "failed";
      }

      if (
        isPassedReconciliation(factCheck, upperSym, upperPeriod) ||
        isPassedReconciliation(recon, upperSym, upperPeriod) ||
        isPassedReconciliation(embeddedVer, upperSym, upperPeriod)
      ) {
        foundPassed = true;
      }

      if (isRecord(item.facts) && item.facts.schema_version === "earnings-facts/v1") {
        foundExtracted = true;
      }
    }
  } catch {
    return "missing";
  }

  if (foundPassed) return "verified";
  return foundExtracted ? "extracted_unverified" : "missing";
}

function calendarDayDiff(dateA: string, dateB: string): number {
  const msA = Date.parse(`${dateA}T00:00:00Z`);
  const msB = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return Infinity;
  return Math.round(Math.abs(msB - msA) / 86_400_000);
}

export function computeBarReturns(
  eventDate: string,
  sortedBars: PriceBarPoint[],
): { dayReturnPct: number | null; nextDayReturnPct: number | null } {
  if (sortedBars.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
    return { dayReturnPct: null, nextDayReturnPct: null };
  }
  const firstDate = sortedBars[0].date;
  const lastDate = sortedBars[sortedBars.length - 1].date;
  if (eventDate < firstDate || eventDate > lastDate) {
    return { dayReturnPct: null, nextDayReturnPct: null };
  }

  const idx = sortedBars.findIndex((b) => b.date >= eventDate);
  if (idx === -1) {
    return { dayReturnPct: null, nextDayReturnPct: null };
  }
  const cur = sortedBars[idx];
  if (calendarDayDiff(eventDate, cur.date) > MAX_FORWARD_BAR_SNAP_DAYS) {
    return { dayReturnPct: null, nextDayReturnPct: null };
  }

  const prev = idx > 0 ? sortedBars[idx - 1] : null;
  const next = idx + 1 < sortedBars.length ? sortedBars[idx + 1] : null;
  const dayReturnPct =
    prev && prev.close > 0
      ? Number((((cur.close - prev.close) / prev.close) * 100).toFixed(2))
      : null;
  const nextDayReturnPct =
    cur.close > 0 && next
      ? Number((((next.close - cur.close) / cur.close) * 100).toFixed(2))
      : null;
  return { dayReturnPct, nextDayReturnPct };
}

export function buildShortLabel(kind: "E" | "N" | "T", title: string): string {
  const periodMatch = title.match(/\b((?:FY)?20\d{2}Q[1-4])\b/i);
  if (kind === "T") {
    if (title.includes("草稿")) return periodMatch ? `${periodMatch[1]} 草稿` : "草稿推演";
    return periodMatch ? `${periodMatch[1]} 发布` : "主线发布";
  }
  if (kind === "E") {
    if (/欧元|加元|票据|发债|融资/.test(title)) return "发债融资 8-K";
    if (periodMatch && /财报|业绩/.test(title)) return `${periodMatch[1]} 财报`;
    return title.replace(/\s+/g, "").slice(0, 9) || "财报 8-K";
  }
  if (/暴跌|大跌/.test(title)) {
    return /财报|业绩/.test(title) ? "财报日暴跌" : "单日大跌";
  }
  if (/DOJ|反垄断|诉讼|裁决/i.test(title)) return "反垄断裁决";
  return title.slice(0, 10) || "市场叙事";
}

export function buildTimelineMarkers({
  symbolEarnings,
  narrative,
  publishedThesis,
  draftThesis,
  priceBars,
}: {
  symbolEarnings: ReportMeta[];
  narrative: NarrativeView | null;
  publishedThesis: ThesisContractView | null;
  draftThesis: ThesisContractView | null;
  priceBars: PriceBarPoint[];
}): TimelineEventMarker[] {
  const timelineMarkers: TimelineEventMarker[] = [];
  const pushMarker = (
    item: Omit<TimelineEventMarker, "shortLabel" | "dayReturnPct" | "nextDayReturnPct"> & {
      shortLabel?: string;
    },
  ) => {
    const returns = computeBarReturns(item.date, priceBars);
    timelineMarkers.push({
      ...item,
      shortLabel: item.shortLabel ?? buildShortLabel(item.kind, item.title),
      dayReturnPct: returns.dayReturnPct,
      nextDayReturnPct: returns.nextDayReturnPct,
    });
  };

  for (const r of symbolEarnings.slice(0, 4)) {
    if (r.date) {
      pushMarker({
        id: `e_${r.id}`,
        date: r.date,
        kind: "E",
        title: `${r.period ?? "财报"} 业绩发布`,
        detail: r.excerpt || r.title,
        impact: "neutral",
      });
    }
  }

  const mergedEarningsReportIds = new Set<string>();
  if (narrative) {
    for (const [idx, ev] of narrative.recentEvents.slice(0, 6).entries()) {
      const evDate = ev.date.slice(0, 10);
      const kind: "E" | "N" = ev.kind === "8k" ? "E" : "N";
      if (kind === "E" && /(?:财报|业绩|earnings|q[1-4])/i.test(ev.title)) {
        const existingEarnings = timelineMarkers.find(
          (m) =>
            m.kind === "E" &&
            m.date === evDate &&
            m.id.startsWith("e_") &&
            !mergedEarningsReportIds.has(m.id),
        );
        if (existingEarnings) {
          mergedEarningsReportIds.add(existingEarnings.id);
          existingEarnings.title = ev.title;
          existingEarnings.shortLabel = buildShortLabel("E", ev.title);
          existingEarnings.impact = ev.impact;
          existingEarnings.detail = [ev.title, existingEarnings.detail]
            .filter(Boolean)
            .join(" ｜ ");
          continue;
        }
      }
      pushMarker({
        id: `n_${idx}_${ev.date}`,
        date: evDate,
        kind,
        title: ev.title,
        detail: `${ev.kind.toUpperCase()} · ${ev.sourceUrl ?? "公开新闻检索"}`,
        impact: ev.impact,
      });
    }
  }

  if (publishedThesis?.asOfDate) {
    pushMarker({
      id: `t_pub_${publishedThesis.fiscalPeriod}`,
      date: publishedThesis.asOfDate.slice(0, 10),
      kind: "T",
      title: `Thesis 发布 (${publishedThesis.fiscalPeriod} · ${publishedThesis.compositeTier}级)`,
      detail: publishedThesis.oneLiner,
      impact: "positive",
    });
  }
  if (draftThesis?.asOfDate) {
    pushMarker({
      id: `t_draft_${draftThesis.fiscalPeriod}`,
      date: draftThesis.asOfDate.slice(0, 10),
      kind: "T",
      title: `自动推演草稿 (${draftThesis.fiscalPeriod} · ${draftThesis.compositeTier}级)`,
      detail: draftThesis.oneLiner,
      impact: "positive",
    });
  }

  timelineMarkers.sort((a, b) => a.date.localeCompare(b.date));
  return timelineMarkers;
}
