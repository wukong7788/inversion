export type ClaimType = "fact" | "management_statement" | "calculation" | "inference";
export type TierLevel = "S" | "A" | "B" | "C" | "D";
export type TrendDirection = "accelerating" | "stable" | "decelerating";
export type HurdleStatus = "cleared" | "in_progress" | "open";
export type SignalStatus = "bullish" | "neutral" | "warning" | "bearish";
export type GraphViewMode = "canvas" | "compare" | "documents";
export type GraphVersionView = "draft" | "published";
export type ValuationVerdict = "undervalued" | "attractive" | "fair" | "stretched" | "overvalued";
export type SecVerificationStatus = "verified" | "failed" | "extracted_unverified" | "missing";
export type PeerRelativePosition = "leading" | "in_line" | "lagging" | "mixed";

export interface PeerBenchmarkRowView {
  symbol: string;
  companyName: string;
  isSubject: boolean;
  fiscalPeriod: string;
  asOfDate: string | null;
  metrics: Record<string, string>;
  highlightNote: string | null;
}

export interface PeerBenchmarkGroupView {
  id: string;
  segmentName: string;
  linkedThesisId: string | null;
  relativePosition: PeerRelativePosition;
  metricColumns: string[];
  rows: PeerBenchmarkRowView[];
  takeaway: string;
  sourceNote: string | null;
}

export interface HurdleItemView {
  challenge: string;
  status: HurdleStatus;
  impactType: "long_term_valuation" | "short_term_volatility";
  resolutionProgress: string;
  marketImplication: string;
}

export interface HurdleTrajectoryView {
  challenge: string;
  quarterlyProgress: Record<string, string>;
  finalStatus: HurdleStatus;
  marketImplication: string;
}

export interface ThesisEvidenceItemView {
  period: string | null;
  asOfDate: string | null;
  point: string;
  metrics: string | null;
  significance: "critical" | "high" | "medium" | "low";
}

export interface ThesisPillarView {
  id: string;
  name: string;
  thesisKey: string;
  keywords: string[];
  tier: TierLevel;
  trend: TrendDirection;
  tierHistoryPath: string;
  coreHypothesis: string;
  revenueSharePct: number;
  expectedGrowthPct: number;
  growthContributionPct: number;
  hurdles: HurdleItemView[];
  strengtheningEvidence: ThesisEvidenceItemView[];
  weakeningEvidence: ThesisEvidenceItemView[];
  nextCatalystsToWatch: string[];
}

export interface ImpliedExpectationsView {
  asOfQuoteTime: string;
  priceUsd: number;
  evUsdB: number;
  implied5yRevCagrPct: number;
  impliedSteadyOpmPct: number;
  historicalRevYoyPct: number | null;
  historicalOpmPct: number | null;
  firstPrinciplesCagrBand: [number, number];
  firstPrinciplesOpmBand: [number, number];
  fairPriceBandUsd: [number, number] | null;
  fairEvBandUsdB: [number, number] | null;
  valuationVerdict: ValuationVerdict | null;
  terminalRoicPct: number | null;
  verdictSummary: string;
}

export interface VariantPerceptionView {
  status: "edge" | "no_edge";
  consensusView: string;
  firstPrinciplesReality: string;
  mismatchMechanism: string;
  confidenceNote: string | null;
}

export interface KillSwitchView {
  id: string;
  condition: string;
  metric: string;
  threshold: string;
  currentReading: string | null;
  status: "safe" | "warning" | "triggered";
  targetNodeId: string | null;
  action: string;
  redTeamModel: string | null;
}

export interface RedTeamSummaryView {
  isolatedContext: boolean;
  runnerMode: string;
  model: string;
  horizonMonths: number;
  fatalScenario: string;
  topAttacks: string[];
  reviewedAtUtc: string | null;
}

export interface ThesisLineageView {
  earningsPeriod: string | null;
  earningsHash: string | null;
  analystReportId: string | null;
  analystHash: string | null;
  narrativeDate: string | null;
  narrativeHash: string | null;
  priceAnchorUsd: number | null;
  compiledAtUtc: string | null;
  compilerMode: string | null;
}

export interface ThesisContractView {
  schemaVersion: "v2" | "v3";
  symbol: string;
  companyName: string;
  fiscalPeriod: string;
  calendarQuarter: string;
  asOfDate: string;
  status: "published" | "draft" | "needs_review";
  sourceReport: string | null;
  compositeTier: TierLevel;
  compositeTrend: TrendDirection;
  badge: string;
  oneLiner: string;
  keyMetricsSnapshot: Record<string, string>;
  hurdleTrajectories: HurdleTrajectoryView[];
  theses: ThesisPillarView[];
  nonThesisContext: string[];
  impliedExpectations: ImpliedExpectationsView | null;
  variantPerception: VariantPerceptionView | null;
  killSwitches: KillSwitchView[];
  redTeamSummary: RedTeamSummaryView | null;
  peerBenchmarks: PeerBenchmarkGroupView[];
  logicChainRef: string | null;
  lineage: ThesisLineageView | null;
}

export interface EvidenceRefView {
  id: string;
  claimType: ClaimType;
  sourceKind: string;
  locator: string;
  quote: string | null;
  sha256: string | null;
  secStatus: string | null;
  reportId: string | null;
  url: string | null;
}

export type LogicColumnKind =
  | "premise"
  | "mechanism"
  | "leading_signal"
  | "financial_lag"
  | "rerating";

export interface LogicNodeView {
  id: string;
  column: LogicColumnKind;
  title: string;
  detail: string;
  claimType: ClaimType;
  evidenceIds: string[];
  signalStatus: SignalStatus | null;
  currentReading: string | null;
  threshold: string | null;
  cadence: string | null;
}

export interface LogicEdgeView {
  source: string;
  target: string;
  lagQuarters: string | null;
  sensitivity: "high" | "medium" | "low";
  note: string | null;
}

export interface PostMortemView {
  quarter: string;
  catalyst: string;
  outcome: "hit" | "miss" | "pending";
  evidenceNote: string;
}

export interface LogicChainView {
  schemaVersion: "logic-chain/v1";
  symbol: string;
  fiscalPeriod: string;
  asOfDate: string;
  status: "published" | "draft";
  nodes: LogicNodeView[];
  edges: LogicEdgeView[];
  killSwitchNodeLinks: Record<string, string>;
  postMortemHistory: PostMortemView[];
  evidenceRefs: EvidenceRefView[];
}

export interface NarrativePointView {
  headline: string;
  summary: string;
  heat: "rising" | "steady" | "fading";
  sourceUrl: string | null;
  publishedAt: string | null;
}

export interface NarrativeEventView {
  date: string;
  kind: "8k" | "13f" | "news" | "regulatory" | "product";
  title: string;
  impact: "positive" | "negative" | "neutral";
  sourceUrl: string | null;
}

export interface LeadingSignalReadingView {
  signalId: string;
  label: string;
  reading: string;
  status: SignalStatus;
  source: string;
  observedAt: string;
}

export interface NarrativeView {
  schemaVersion: "narrative/v1";
  isolationTag: "consensus_narrative";
  allowedStages: number[];
  symbol: string;
  asOfDate: string;
  generatedAtUtc: string;
  collectorEngine: string;
  collectorModel: string;
  collectorSources: string[];
  bullNarratives: NarrativePointView[];
  bearNarratives: NarrativePointView[];
  recentEvents: NarrativeEventView[];
  leadingSignalReadings: LeadingSignalReadingView[];
  contentSha256: string;
}

export interface EarningsCallClaimView {
  id: string | null;
  locator: string | null;
  summary: string;
  quote: string;
}

export interface EarningsSummaryView {
  symbol: string;
  fiscalPeriod: string;
  sourceKind: string;
  sourcePath: string;
  sourceSha256: string;
  sha256Verified: boolean;
  claims: EarningsCallClaimView[];
}

export interface LineageNodeState {
  status: "fresh" | "stale" | "draft_pending" | "missing";
  label: string;
  detail: string;
}

export interface LineageFreshnessView {
  earnings: LineageNodeState;
  analyst: LineageNodeState;
  narrative: LineageNodeState;
  thesis: LineageNodeState;
  staleReasons: string[];
}

export interface HurdleTransitionView {
  challenge: string;
  fromStatus: HurdleStatus | null;
  toStatus: HurdleStatus;
}

export interface DraftDiffSummaryView {
  hasPublished: boolean;
  publishedPeriod: string | null;
  draftPeriod: string;
  tierChanged: boolean;
  publishedTier: TierLevel | null;
  draftTier: TierLevel;
  impliedCagrDeltaPct: number | null;
  hurdleTransitions: HurdleTransitionView[];
  killSwitchCountDelta: number;
}

export interface PriceBarPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface TimelineEventMarker {
  id: string;
  date: string;
  kind: "E" | "N" | "T";
  shortLabel: string;
  title: string;
  detail: string;
  impact: "positive" | "negative" | "neutral";
  dayReturnPct: number | null;
  nextDayReturnPct: number | null;
}

export interface ThemeCompareEntry {
  symbol: string;
  companyName: string;
  fiscalPeriod: string;
  status: "published" | "draft" | "needs_review";
  thesisName: string;
  tier: TierLevel;
  trend: TrendDirection;
  revenueSharePct: number;
  expectedGrowthPct: number;
  growthContributionPct: number;
  tierHistoryPath: string;
  coreHypothesis: string;
  hurdleClearedCount: number;
  hurdleTotalCount: number;
}

export interface ThemeCompareGroup {
  thesisKey: string;
  entries: ThemeCompareEntry[];
}

export interface TickerGraphCanvasData {
  symbol: string;
  availableGraphSymbols: string[];
  publishedThesis: ThesisContractView | null;
  draftThesis: ThesisContractView | null;
  activeVersion: GraphVersionView;
  activeThesis: ThesisContractView | null;
  publishedLogicChain: LogicChainView | null;
  draftLogicChain: LogicChainView | null;
  activeLogicChain: LogicChainView | null;
  narrative: NarrativeView | null;
  earningsSummaries: EarningsSummaryView[];
  hasVerifiedSecFacts: boolean;
  secVerificationStatus: SecVerificationStatus;
  lineageFreshness: LineageFreshnessView;
  draftDiff: DraftDiffSummaryView | null;
  priceBars: PriceBarPoint[];
  timelineMarkers: TimelineEventMarker[];
  themeCompareGroups: ThemeCompareGroup[];
}
