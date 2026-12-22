import fs from "node:fs/promises";
import path from "node:path";
import type {
  GraphVersionView,
  LineageFreshnessView,
  ThemeCompareEntry,
  ThemeCompareGroup,
  TickerGraphCanvasData,
} from "~/components/graph/types";
import {
  getEarningsReportsDir,
  getResearchLogicChainsDir,
  getResearchNarrativesDir,
  getResearchThesesDir,
} from "~/utils/paths.server";
import {
  discardGraphDraft,
  isValidGraphSymbol,
  promoteGraphDraft,
} from "~/utils/graph-draft.server";
import { getReportsOverview, type ReportMeta } from "~/utils/reports.server";
import {
  computeDraftDiff,
  parseLogicChain,
  parseNarrative,
  parseThesisContract,
} from "./graph-parsers.server";
import {
  buildTimelineMarkers,
  getSecVerificationStatus,
  loadEarningsSummaries,
  loadPriceBarsForSymbol,
  readJsonUnknown,
  sha256File,
} from "./graph-timeline.server";

export {
  computeDraftDiff,
  discardGraphDraft,
  parseLogicChain,
  parseNarrative,
  parseThesisContract,
  promoteGraphDraft,
};

export function normalizeGraphSymbol(raw: string | null | undefined): string | null {
  return isValidGraphSymbol(raw);
}

async function loadThemeCompareGroups(): Promise<ThemeCompareGroup[]> {
  const thesesRoot = getResearchThesesDir();
  const groupMap = new Map<string, ThemeCompareEntry[]>();
  try {
    const dirs = await fs.readdir(thesesRoot, { withFileTypes: true });
    for (const dir of dirs) {
      if (!dir.isDirectory() || dir.name.startsWith(".")) continue;
      const draftRaw = await readJsonUnknown(path.join(thesesRoot, dir.name, "draft.json"));
      const pubRaw = await readJsonUnknown(path.join(thesesRoot, dir.name, "latest.json"));
      const parsed = parseThesisContract(pubRaw) ?? parseThesisContract(draftRaw);
      if (!parsed) continue;
      for (const pillar of parsed.theses) {
        const key = pillar.thesisKey || pillar.id;
        const list = groupMap.get(key) ?? [];
        const cleared = pillar.hurdles.filter((h) => h.status === "cleared").length;
        list.push({
          symbol: parsed.symbol,
          companyName: parsed.companyName,
          fiscalPeriod: parsed.fiscalPeriod,
          status: parsed.status,
          thesisName: pillar.name,
          tier: pillar.tier,
          trend: pillar.trend,
          revenueSharePct: pillar.revenueSharePct,
          expectedGrowthPct: pillar.expectedGrowthPct,
          growthContributionPct: pillar.growthContributionPct,
          tierHistoryPath: pillar.tierHistoryPath,
          coreHypothesis: pillar.coreHypothesis,
          hurdleClearedCount: cleared,
          hurdleTotalCount: pillar.hurdles.length,
        });
        groupMap.set(key, list);
      }
    }
  } catch {
    return [];
  }
  return Array.from(groupMap.entries())
    .map(([thesisKey, entries]) => ({
      thesisKey,
      entries: entries.sort((a, b) => b.growthContributionPct - a.growthContributionPct),
    }))
    .sort((a, b) => b.entries.length - a.entries.length || a.thesisKey.localeCompare(b.thesisKey));
}

export async function listGraphAvailableSymbols(overviewSymbols: string[] = []): Promise<string[]> {
  const symSet = new Set<string>(overviewSymbols.map((s) => s.toUpperCase()));
  const roots = [getResearchThesesDir(), getResearchLogicChainsDir(), getResearchNarrativesDir()];
  for (const root of roots) {
    try {
      const entries = await fs.readdir(root, { withFileTypes: true });
      for (const e of entries) {
        if (e.isDirectory() && isValidGraphSymbol(e.name)) {
          symSet.add(e.name.toUpperCase());
        }
      }
    } catch {
      // Missing optional directory is fine.
    }
  }
  return Array.from(symSet).sort();
}

export async function loadTickerGraphCanvasData(
  requestedSymbol: string | null,
  requestedVersion: string | null,
  reportsOverview?: { analyst: ReportMeta[]; earnings: ReportMeta[]; availableSymbols: string[] },
): Promise<TickerGraphCanvasData> {
  const overview = reportsOverview ?? (await getReportsOverview());
  const availableGraphSymbols = await listGraphAvailableSymbols(overview.availableSymbols);

  const normalizedReq = normalizeGraphSymbol(requestedSymbol);
  const symbol =
    normalizedReq ??
    (availableGraphSymbols.includes("GOOGL") ? "GOOGL" : (availableGraphSymbols[0] ?? "GOOGL"));
  const selectorSymbols = Array.from(new Set([...availableGraphSymbols, symbol])).sort();

  const thesisDir = path.join(getResearchThesesDir(), symbol);
  const chainDir = path.join(getResearchLogicChainsDir(), symbol);
  const narrativePath = path.join(getResearchNarrativesDir(), symbol, "latest.json");

  const [
    pubThesisRaw,
    draftThesisRaw,
    pubChainRaw,
    draftChainRaw,
    narrativeRaw,
    earningsSummaries,
    priceBars,
    themeCompareGroups,
  ] = await Promise.all([
    readJsonUnknown(path.join(thesisDir, "latest.json")),
    readJsonUnknown(path.join(thesisDir, "draft.json")),
    readJsonUnknown(path.join(chainDir, "latest.json")),
    readJsonUnknown(path.join(chainDir, "draft.json")),
    readJsonUnknown(narrativePath),
    loadEarningsSummaries(symbol),
    loadPriceBarsForSymbol(symbol),
    loadThemeCompareGroups(),
  ]);

  const publishedThesis = parseThesisContract(pubThesisRaw);
  const draftThesis = parseThesisContract(draftThesisRaw);
  const publishedLogicChain = parseLogicChain(pubChainRaw);
  const draftLogicChain = parseLogicChain(draftChainRaw);
  const narrative = parseNarrative(narrativeRaw);

  let activeVersion: GraphVersionView = "published";
  if (requestedVersion === "draft" && draftThesis) {
    activeVersion = "draft";
  } else if (requestedVersion === "published" && publishedThesis) {
    activeVersion = "published";
  } else if (draftThesis && !publishedThesis) {
    activeVersion = "draft";
  } else if (draftThesis && requestedVersion !== "published") {
    activeVersion = "draft";
  }

  const activeThesis =
    activeVersion === "draft" ? (draftThesis ?? publishedThesis) : (publishedThesis ?? draftThesis);
  const activeLogicChain =
    activeVersion === "draft"
      ? (draftLogicChain ?? publishedLogicChain)
      : (publishedLogicChain ?? draftLogicChain);

  const symbolEarnings = overview.earnings.filter((r) => r.symbol === symbol && !r.isTtm);
  const latestEarnings = symbolEarnings[0] ?? null;
  const symbolAnalyst = overview.analyst.filter(
    (r) => r.symbol === symbol || r.symbols.includes(symbol),
  );
  const latestAnalyst = symbolAnalyst[0] ?? null;

  const targetPeriod = activeThesis?.fiscalPeriod ?? latestEarnings?.period ?? null;
  const [secVerificationStatus, earningsHash, analystHash] = await Promise.all([
    getSecVerificationStatus(symbol, targetPeriod),
    latestEarnings
      ? sha256File(path.join(getEarningsReportsDir(), latestEarnings.id))
      : Promise.resolve(null),
    latestAnalyst
      ? sha256File(path.join(getEarningsReportsDir(), latestAnalyst.id))
      : Promise.resolve(null),
  ]);
  const hasVerifiedSecFacts = secVerificationStatus === "verified";

  const staleReasons: string[] = [];
  const pubLineage = publishedThesis?.lineage;
  if (publishedThesis && earningsHash && pubLineage?.earningsHash !== earningsHash) {
    staleReasons.push("新财报尚未合入已发布 Thesis");
  }
  if (publishedThesis && analystHash && pubLineage?.analystHash !== analystHash) {
    staleReasons.push("同业对比报告已更新");
  }
  if (
    publishedThesis &&
    narrative?.contentSha256 &&
    pubLineage?.narrativeHash !== narrative.contentSha256
  ) {
    staleReasons.push("叙事快照已更新");
  }

  const peerCount = activeThesis?.peerBenchmarks.length ?? 0;
  const lineageFreshness: LineageFreshnessView = {
    earnings: latestEarnings
      ? {
          status: secVerificationStatus === "failed" ? "stale" : "fresh",
          label: latestEarnings.period ?? "最新季报",
          detail:
            secVerificationStatus === "verified"
              ? "SEC 自动对账通过"
              : secVerificationStatus === "failed"
                ? "SEC 对账未通过"
                : secVerificationStatus === "extracted_unverified"
                  ? "已提取 GAAP 事实 · 待 SEC 对账"
                  : "已归档财报",
        }
      : { status: "missing", label: "缺失财报", detail: "待运行 earnings_watch" },
    analyst: latestAnalyst
      ? {
          status: "fresh",
          label: latestAnalyst.period ?? "同业对决",
          detail:
            peerCount > 0
              ? `${latestAnalyst.filename} · ${peerCount} 组对标`
              : latestAnalyst.filename,
        }
      : peerCount > 0
        ? {
            status: "fresh",
            label: `${peerCount} 组行业对标`,
            detail: "已嵌入分部同业矩阵",
          }
        : { status: "missing", label: "缺失同业表", detail: "待运行 analyst_benchmark" },
    narrative: narrative
      ? {
          status: "fresh",
          label: narrative.asOfDate,
          detail: "全网新闻与 8-K/13F",
        }
      : { status: "missing", label: "缺失叙事", detail: "待运行 narrative_pulse" },
    thesis: draftThesis
      ? {
          status: "draft_pending",
          label: `草稿 ${draftThesis.fiscalPeriod}`,
          detail: publishedThesis
            ? `已发布 ${publishedThesis.fiscalPeriod} · 有待审草稿`
            : "待审草稿（未发布）",
        }
      : publishedThesis
        ? {
            status: staleReasons.length > 0 ? "stale" : "fresh",
            label: publishedThesis.fiscalPeriod,
            detail: staleReasons.length > 0 ? staleReasons.join(" · ") : "与上游基石同步",
          }
        : { status: "missing", label: "未建图谱", detail: "等待 Stage 0-5 推演" },
    staleReasons,
  };

  const timelineMarkers = buildTimelineMarkers({
    symbolEarnings,
    narrative,
    publishedThesis,
    draftThesis,
    priceBars,
  });

  return {
    symbol,
    availableGraphSymbols: selectorSymbols,
    publishedThesis,
    draftThesis,
    activeVersion,
    activeThesis,
    publishedLogicChain,
    draftLogicChain,
    activeLogicChain,
    narrative,
    earningsSummaries,
    hasVerifiedSecFacts,
    secVerificationStatus,
    lineageFreshness,
    draftDiff: computeDraftDiff(publishedThesis, draftThesis),
    priceBars,
    timelineMarkers,
    themeCompareGroups,
  };
}
