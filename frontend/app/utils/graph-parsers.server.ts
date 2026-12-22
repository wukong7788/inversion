import type {
  ClaimType,
  DraftDiffSummaryView,
  EvidenceRefView,
  HurdleItemView,
  HurdleStatus,
  HurdleTrajectoryView,
  ImpliedExpectationsView,
  KillSwitchView,
  LeadingSignalReadingView,
  LogicChainView,
  LogicColumnKind,
  LogicEdgeView,
  LogicNodeView,
  NarrativeEventView,
  NarrativePointView,
  NarrativeView,
  PeerBenchmarkGroupView,
  PeerBenchmarkRowView,
  PeerRelativePosition,
  PostMortemView,
  RedTeamSummaryView,
  SignalStatus,
  ThesisContractView,
  ThesisEvidenceItemView,
  ThesisLineageView,
  ThesisPillarView,
  TierLevel,
  TrendDirection,
  ValuationVerdict,
  VariantPerceptionView,
} from "~/components/graph/types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function asFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function asTier(value: unknown): TierLevel {
  return value === "S" || value === "A" || value === "B" || value === "C" || value === "D"
    ? value
    : "B";
}

function asTrend(value: unknown): TrendDirection {
  return value === "accelerating" || value === "decelerating" ? value : "stable";
}

function asHurdleStatus(value: unknown): HurdleStatus {
  return value === "cleared" || value === "in_progress" ? value : "open";
}

function asClaimType(value: unknown): ClaimType {
  return value === "fact" || value === "management_statement" || value === "calculation"
    ? value
    : "inference";
}

function asSignalStatus(value: unknown): SignalStatus {
  return value === "bullish" || value === "warning" || value === "bearish" ? value : "neutral";
}

function asValuationVerdict(value: unknown): ValuationVerdict | null {
  return value === "undervalued" ||
    value === "attractive" ||
    value === "fair" ||
    value === "stretched" ||
    value === "overvalued"
    ? value
    : null;
}

function asPeerRelativePosition(value: unknown): PeerRelativePosition {
  return value === "leading" || value === "in_line" || value === "lagging" ? value : "mixed";
}

function asNullablePair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const a = asNullableNumber(value[0]);
  const b = asNullableNumber(value[1]);
  return a !== null && b !== null ? [a, b] : null;
}

export function parseThesisContract(raw: unknown): ThesisContractView | null {
  if (!isRecord(raw)) return null;
  const symbol = asNullableString(raw.symbol)?.toUpperCase();
  const fiscalPeriod = asNullableString(raw.fiscal_period);
  const overall = isRecord(raw.overall_summary) ? raw.overall_summary : null;
  if (
    !symbol ||
    !fiscalPeriod ||
    !overall ||
    !Array.isArray(raw.theses) ||
    raw.theses.length === 0
  ) {
    return null;
  }

  const keyMetricsRaw = isRecord(overall.key_metrics_snapshot) ? overall.key_metrics_snapshot : {};
  const keyMetricsSnapshot: Record<string, string> = {};
  for (const [k, v] of Object.entries(keyMetricsRaw)) {
    if (typeof v === "string") keyMetricsSnapshot[k] = v;
  }

  const hurdleTrajectories: HurdleTrajectoryView[] = Array.isArray(raw.hurdle_trajectories)
    ? raw.hurdle_trajectories.filter(isRecord).map((ht) => {
        const qpRaw = isRecord(ht.quarterly_progress) ? ht.quarterly_progress : {};
        const quarterlyProgress: Record<string, string> = {};
        for (const [q, desc] of Object.entries(qpRaw)) {
          if (typeof desc === "string") quarterlyProgress[q] = desc;
        }
        return {
          challenge: asString(ht.challenge),
          quarterlyProgress,
          finalStatus: asHurdleStatus(ht.final_status),
          marketImplication: asString(ht.market_implication),
        };
      })
    : [];

  const theses: ThesisPillarView[] = raw.theses.filter(isRecord).map((t) => {
    const bm = isRecord(t.business_metrics) ? t.business_metrics : {};
    const hurdles: HurdleItemView[] = Array.isArray(t.hurdles)
      ? t.hurdles.filter(isRecord).map((h) => ({
          challenge: asString(h.challenge),
          status: asHurdleStatus(h.status),
          impactType:
            h.impact_type === "short_term_volatility"
              ? "short_term_volatility"
              : "long_term_valuation",
          resolutionProgress: asString(h.resolution_progress),
          marketImplication: asString(h.market_implication),
        }))
      : [];
    const parseEvList = (arr: unknown): ThesisEvidenceItemView[] =>
      Array.isArray(arr)
        ? arr.filter(isRecord).map((e) => ({
            period: asNullableString(e.period),
            asOfDate: asNullableString(e.as_of_date),
            point: asString(e.point),
            metrics: asNullableString(e.metrics),
            significance:
              e.significance === "critical" ||
              e.significance === "medium" ||
              e.significance === "low"
                ? e.significance
                : "high",
          }))
        : [];
    return {
      id: asString(t.id),
      name: asString(t.name),
      thesisKey: asString(t.thesis_key),
      keywords: asStringArray(t.keywords),
      tier: asTier(t.tier),
      trend: asTrend(t.trend),
      tierHistoryPath: asString(t.tier_history_path),
      coreHypothesis: asString(t.core_hypothesis),
      revenueSharePct: asFiniteNumber(bm.revenue_share_pct),
      expectedGrowthPct: asFiniteNumber(bm.expected_growth_pct),
      growthContributionPct: asFiniteNumber(bm.growth_contribution_pct),
      hurdles,
      strengtheningEvidence: parseEvList(t.strengthening_evidence),
      weakeningEvidence: parseEvList(t.weakening_evidence),
      nextCatalystsToWatch: asStringArray(t.next_catalysts_to_watch),
    };
  });

  let impliedExpectations: ImpliedExpectationsView | null = null;
  if (isRecord(raw.implied_expectations)) {
    const ie = raw.implied_expectations;
    const cagrBand = Array.isArray(ie.first_principles_cagr_band)
      ? ie.first_principles_cagr_band
      : [];
    const opmBand = Array.isArray(ie.first_principles_opm_band) ? ie.first_principles_opm_band : [];
    impliedExpectations = {
      asOfQuoteTime: asString(ie.as_of_quote_time),
      priceUsd: asFiniteNumber(ie.price_usd),
      evUsdB: asFiniteNumber(ie.ev_usd_b),
      implied5yRevCagrPct: asFiniteNumber(ie.implied_5y_rev_cagr_pct),
      impliedSteadyOpmPct: asFiniteNumber(ie.implied_steady_opm_pct),
      historicalRevYoyPct: asNullableNumber(ie.historical_rev_yoy_pct),
      historicalOpmPct: asNullableNumber(ie.historical_opm_pct),
      firstPrinciplesCagrBand: [asFiniteNumber(cagrBand[0]), asFiniteNumber(cagrBand[1])],
      firstPrinciplesOpmBand: [asFiniteNumber(opmBand[0]), asFiniteNumber(opmBand[1])],
      fairPriceBandUsd: asNullablePair(ie.fair_price_band_usd),
      fairEvBandUsdB: asNullablePair(ie.fair_ev_band_usd_b),
      valuationVerdict: asValuationVerdict(ie.valuation_verdict),
      terminalRoicPct: asNullableNumber(ie.terminal_roic_pct),
      verdictSummary: asString(ie.verdict_summary),
    };
  }

  let variantPerception: VariantPerceptionView | null = null;
  if (isRecord(raw.variant_perception)) {
    const vp = raw.variant_perception;
    variantPerception = {
      status: vp.status === "no_edge" ? "no_edge" : "edge",
      consensusView: asString(vp.consensus_view),
      firstPrinciplesReality: asString(vp.first_principles_reality),
      mismatchMechanism: asString(vp.mismatch_mechanism),
      confidenceNote: asNullableString(vp.confidence_note),
    };
  }

  const killSwitches: KillSwitchView[] = Array.isArray(raw.kill_switches)
    ? raw.kill_switches.filter(isRecord).map((ks) => ({
        id: asString(ks.id),
        condition: asString(ks.condition),
        metric: asString(ks.metric),
        threshold: asString(ks.threshold),
        currentReading: asNullableString(ks.current_reading),
        status: ks.status === "warning" || ks.status === "triggered" ? ks.status : "safe",
        targetNodeId: asNullableString(ks.target_node_id),
        action: asString(ks.action),
        redTeamModel: asNullableString(ks.red_team_model),
      }))
    : [];

  let redTeamSummary: RedTeamSummaryView | null = null;
  if (isRecord(raw.red_team_summary)) {
    const rts = raw.red_team_summary;
    redTeamSummary = {
      isolatedContext: rts.isolated_context !== false,
      runnerMode: asString(rts.runner_mode, "agy_dual_subagent"),
      model: asString(rts.model),
      horizonMonths: asFiniteNumber(rts.horizon_months, 24),
      fatalScenario: asString(rts.fatal_scenario),
      topAttacks: asStringArray(rts.top_attacks),
      reviewedAtUtc: asNullableString(rts.reviewed_at_utc),
    };
  }

  let lineage: ThesisLineageView | null = null;
  if (isRecord(raw.lineage)) {
    const lin = raw.lineage;
    lineage = {
      earningsPeriod: asNullableString(lin.earnings_period),
      earningsHash: asNullableString(lin.earnings_hash),
      analystReportId: asNullableString(lin.analyst_report_id),
      analystHash: asNullableString(lin.analyst_hash),
      narrativeDate: asNullableString(lin.narrative_date),
      narrativeHash: asNullableString(lin.narrative_hash),
      priceAnchorUsd: asNullableNumber(lin.price_anchor_usd),
      compiledAtUtc: asNullableString(lin.compiled_at_utc),
      compilerMode: asNullableString(lin.compiler_mode),
    };
  }

  const peerBenchmarks: PeerBenchmarkGroupView[] = Array.isArray(raw.peer_benchmarks)
    ? raw.peer_benchmarks
        .filter(isRecord)
        .map((grp): PeerBenchmarkGroupView | null => {
          const segmentName = asNullableString(grp.segment_name);
          const metricColumns = asStringArray(grp.metric_columns);
          const rawRows = Array.isArray(grp.rows) ? grp.rows.filter(isRecord) : [];
          const rows: PeerBenchmarkRowView[] = rawRows
            .map((r): PeerBenchmarkRowView | null => {
              const rowSym = asNullableString(r.symbol)?.toUpperCase();
              if (!rowSym) return null;
              const rawMetrics = isRecord(r.metrics) ? r.metrics : {};
              const metrics: Record<string, string> = {};
              for (const [mk, mv] of Object.entries(rawMetrics)) {
                if (typeof mv === "string") metrics[mk] = mv;
              }
              return {
                symbol: rowSym,
                companyName: asString(r.company_name, rowSym),
                isSubject: Boolean(r.is_subject),
                fiscalPeriod: asString(r.fiscal_period),
                asOfDate: asNullableString(r.as_of_date),
                metrics,
                highlightNote: asNullableString(r.highlight_note),
              };
            })
            .filter((r): r is PeerBenchmarkRowView => r !== null);
          if (!segmentName || metricColumns.length === 0 || rows.length === 0) return null;
          return {
            id: asString(grp.id, segmentName),
            segmentName,
            linkedThesisId: asNullableString(grp.linked_thesis_id),
            relativePosition: asPeerRelativePosition(grp.relative_position),
            metricColumns,
            rows,
            takeaway: asString(grp.takeaway),
            sourceNote: asNullableString(grp.source_note),
          };
        })
        .filter((g): g is PeerBenchmarkGroupView => g !== null)
    : [];

  return {
    schemaVersion: raw.schema_version === "v3" ? "v3" : "v2",
    symbol,
    companyName: asString(raw.company_name, symbol),
    fiscalPeriod,
    calendarQuarter: asString(raw.calendar_quarter, fiscalPeriod),
    asOfDate: asString(raw.as_of_date),
    status: raw.status === "draft" || raw.status === "needs_review" ? raw.status : "published",
    sourceReport: asNullableString(raw.source_report),
    compositeTier: asTier(overall.composite_tier),
    compositeTrend: asTrend(overall.composite_trend),
    badge: asString(overall.badge),
    oneLiner: asString(overall.one_liner),
    keyMetricsSnapshot,
    hurdleTrajectories,
    theses,
    nonThesisContext: asStringArray(raw.non_thesis_context),
    impliedExpectations,
    variantPerception,
    killSwitches,
    redTeamSummary,
    peerBenchmarks,
    logicChainRef: asNullableString(raw.logic_chain_ref),
    lineage,
  };
}

export function parseLogicChain(raw: unknown): LogicChainView | null {
  if (!isRecord(raw) || raw.schema_version !== "logic-chain/v1") return null;
  const symbol = asNullableString(raw.symbol)?.toUpperCase();
  const fiscalPeriod = asNullableString(raw.fiscal_period);
  if (!symbol || !fiscalPeriod || !Array.isArray(raw.nodes)) return null;

  const validCol = (col: unknown): LogicColumnKind =>
    col === "premise" || col === "mechanism" || col === "leading_signal" || col === "financial_lag"
      ? col
      : "rerating";

  const nodes: LogicNodeView[] = raw.nodes.filter(isRecord).map((n) => ({
    id: asString(n.id),
    column: validCol(n.column),
    title: asString(n.title),
    detail: asString(n.detail),
    claimType: asClaimType(n.claim_type),
    evidenceIds: asStringArray(n.evidence_ids),
    signalStatus: n.signal_status ? asSignalStatus(n.signal_status) : null,
    currentReading: asNullableString(n.current_reading),
    threshold: asNullableString(n.threshold),
    cadence: asNullableString(n.cadence),
  }));

  const edges: LogicEdgeView[] = Array.isArray(raw.edges)
    ? raw.edges.filter(isRecord).map((e) => ({
        source: asString(e.source),
        target: asString(e.target),
        lagQuarters: asNullableString(e.lag_quarters),
        sensitivity: e.sensitivity === "high" || e.sensitivity === "low" ? e.sensitivity : "medium",
        note: asNullableString(e.note),
      }))
    : [];

  const linksRaw = isRecord(raw.kill_switch_node_links) ? raw.kill_switch_node_links : {};
  const killSwitchNodeLinks: Record<string, string> = {};
  for (const [k, v] of Object.entries(linksRaw)) {
    if (typeof v === "string" && v.trim()) killSwitchNodeLinks[k] = v;
  }

  const postMortemHistory: PostMortemView[] = Array.isArray(raw.post_mortem_history)
    ? raw.post_mortem_history.filter(isRecord).map((pm) => ({
        quarter: asString(pm.quarter),
        catalyst: asString(pm.catalyst),
        outcome: pm.outcome === "hit" || pm.outcome === "miss" ? pm.outcome : "pending",
        evidenceNote: asString(pm.evidence_note),
      }))
    : [];

  const evidenceRefs: EvidenceRefView[] = Array.isArray(raw.evidence_refs)
    ? raw.evidence_refs.filter(isRecord).map((er) => ({
        id: asString(er.id),
        claimType: asClaimType(er.claim_type),
        sourceKind: asString(er.source_kind),
        locator: asString(er.locator),
        quote: asNullableString(er.quote),
        sha256: asNullableString(er.sha256),
        secStatus: asNullableString(er.sec_status),
        reportId: asNullableString(er.report_id),
        url: asNullableString(er.url),
      }))
    : [];

  return {
    schemaVersion: "logic-chain/v1",
    symbol,
    fiscalPeriod,
    asOfDate: asString(raw.as_of_date),
    status: raw.status === "draft" ? "draft" : "published",
    nodes,
    edges,
    killSwitchNodeLinks,
    postMortemHistory,
    evidenceRefs,
  };
}

export function parseNarrative(raw: unknown): NarrativeView | null {
  if (!isRecord(raw) || raw.schema_version !== "narrative/v1") return null;
  const symbol = asNullableString(raw.symbol)?.toUpperCase();
  if (!symbol) return null;
  const collector = isRecord(raw.collector) ? raw.collector : {};

  const parsePoints = (arr: unknown): NarrativePointView[] =>
    Array.isArray(arr)
      ? arr.filter(isRecord).map((p) => ({
          headline: asString(p.headline),
          summary: asString(p.summary),
          heat: p.heat === "rising" || p.heat === "fading" ? p.heat : "steady",
          sourceUrl: asNullableString(p.source_url),
          publishedAt: asNullableString(p.published_at),
        }))
      : [];

  const recentEvents: NarrativeEventView[] = Array.isArray(raw.recent_events)
    ? raw.recent_events.filter(isRecord).map((ev) => ({
        date: asString(ev.date),
        kind:
          ev.kind === "8k" || ev.kind === "13f" || ev.kind === "regulatory" || ev.kind === "product"
            ? ev.kind
            : "news",
        title: asString(ev.title),
        impact: ev.impact === "positive" || ev.impact === "negative" ? ev.impact : "neutral",
        sourceUrl: asNullableString(ev.source_url),
      }))
    : [];

  const leadingSignalReadings: LeadingSignalReadingView[] = Array.isArray(
    raw.leading_signal_readings,
  )
    ? raw.leading_signal_readings.filter(isRecord).map((sig) => ({
        signalId: asString(sig.signal_id),
        label: asString(sig.label),
        reading: asString(sig.reading),
        status: asSignalStatus(sig.status),
        source: asString(sig.source),
        observedAt: asString(sig.observed_at),
      }))
    : [];

  return {
    schemaVersion: "narrative/v1",
    isolationTag: "consensus_narrative",
    allowedStages: Array.isArray(raw.allowed_stages)
      ? raw.allowed_stages.filter((n): n is number => typeof n === "number")
      : [2, 4, 5],
    symbol,
    asOfDate: asString(raw.as_of_date),
    generatedAtUtc: asString(raw.generated_at_utc),
    collectorEngine: asString(collector.engine, "agy"),
    collectorModel: asString(collector.model, "gemini-4-hydrogen"),
    collectorSources: asStringArray(collector.sources),
    bullNarratives: parsePoints(raw.dominant_bull_narratives),
    bearNarratives: parsePoints(raw.dominant_bear_narratives),
    recentEvents,
    leadingSignalReadings,
    contentSha256: asString(raw.content_sha256),
  };
}

export function computeDraftDiff(
  published: ThesisContractView | null,
  draft: ThesisContractView | null,
): DraftDiffSummaryView | null {
  if (!draft) return null;
  if (!published) {
    return {
      hasPublished: false,
      publishedPeriod: null,
      draftPeriod: draft.fiscalPeriod,
      tierChanged: true,
      publishedTier: null,
      draftTier: draft.compositeTier,
      impliedCagrDeltaPct: null,
      hurdleTransitions: draft.hurdleTrajectories.map((ht) => ({
        challenge: ht.challenge,
        fromStatus: null,
        toStatus: ht.finalStatus,
      })),
      killSwitchCountDelta: draft.killSwitches.length,
    };
  }

  const pubMap = new Map(published.hurdleTrajectories.map((h) => [h.challenge, h.finalStatus]));
  const transitions = draft.hurdleTrajectories
    .filter((h) => pubMap.get(h.challenge) !== h.finalStatus)
    .map((h) => ({
      challenge: h.challenge,
      fromStatus: pubMap.get(h.challenge) ?? null,
      toStatus: h.finalStatus,
    }));

  const cagrDelta =
    published.impliedExpectations && draft.impliedExpectations
      ? Number(
          (
            draft.impliedExpectations.implied5yRevCagrPct -
            published.impliedExpectations.implied5yRevCagrPct
          ).toFixed(2),
        )
      : null;

  return {
    hasPublished: true,
    publishedPeriod: published.fiscalPeriod,
    draftPeriod: draft.fiscalPeriod,
    tierChanged: published.compositeTier !== draft.compositeTier,
    publishedTier: published.compositeTier,
    draftTier: draft.compositeTier,
    impliedCagrDeltaPct: cagrDelta,
    hurdleTransitions: transitions,
    killSwitchCountDelta: draft.killSwitches.length - published.killSwitches.length,
  };
}
