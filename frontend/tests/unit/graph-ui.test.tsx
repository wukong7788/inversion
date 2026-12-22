import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HurdleSwimlaneMatrix } from "~/components/graph/hurdle-swimlane-matrix";
import { ImpliedBarAndBubbles } from "~/components/graph/implied-bar-and-bubbles";
import { LogicChainDag } from "~/components/graph/logic-chain-dag";
import { ThemeCompareView } from "~/components/graph/theme-compare-view";
import { TickerGraphHeader } from "~/components/graph/ticker-graph-header";
import { TickerGraphHero } from "~/components/graph/ticker-graph-hero";
import type {
  DraftDiffSummaryView,
  LineageFreshnessView,
  LogicChainView,
  ThemeCompareGroup,
  ThesisContractView,
} from "~/components/graph/types";

function makeThesis(overrides: Partial<ThesisContractView> = {}): ThesisContractView {
  return {
    schemaVersion: "v3",
    symbol: "NVDA",
    companyName: "NVIDIA Corporation",
    fiscalPeriod: "FY2026Q4",
    calendarQuarter: "2025Q4",
    asOfDate: "2026-02-26",
    status: "published",
    sourceReport: null,
    compositeTier: "S",
    compositeTrend: "accelerating",
    badge: "S级 · 加速主升",
    oneLiner: "Blackwell 机架出货放量对冲毛利率爬坡担忧，数据中心自由现金流维持高增速。",
    keyMetricsSnapshot: {
      Revenue_Q4: "$39.3B",
      Operating_Income_Q4: "$24.0B",
      FCF_Q3_TTM: "$60.8B",
    },
    hurdleTrajectories: [
      {
        challenge: "Blackwell 良率与毛利率承压",
        quarterlyProgress: {
          "2025Q3": "🟨 工程样本阶段，毛利率指引回落至 73%",
          "2025Q4": "🟩 全面量产爬坡，毛利率守住 73.5%",
          "2026Q1": "🟧 仍需观察新一代机架交付节奏",
        },
        finalStatus: "in_progress",
        marketImplication: "若毛利率守稳 73% 以上，市场对周期见顶的折价将解除。",
      },
    ],
    theses: [
      {
        id: "dc_ai",
        name: "数据中心 AI 算力",
        thesisKey: "ai_compute",
        keywords: ["Blackwell", "GPU"],
        tier: "S",
        trend: "accelerating",
        tierHistoryPath: "A -> S",
        coreHypothesis: "超大规模云厂商资本开支继续向推理与多模态训练倾斜。",
        revenueSharePct: 88.0,
        expectedGrowthPct: 52.0,
        growthContributionPct: 45.8,
        hurdles: [],
        strengtheningEvidence: [],
        weakeningEvidence: [],
        nextCatalystsToWatch: ["下季 Blackwell Ultra 出货指引"],
      },
    ],
    nonThesisContext: ["游戏显卡短期库存波动不改数据中心主线"],
    impliedExpectations: {
      asOfQuoteTime: "2026-02-26T16:00:00Z",
      priceUsd: 135.5,
      evUsdB: 3280,
      implied5yRevCagrPct: 22.5,
      impliedSteadyOpmPct: 58.0,
      historicalRevYoyPct: 78.0,
      historicalOpmPct: 61.1,
      firstPrinciplesCagrBand: [18.0, 26.0],
      firstPrinciplesOpmBand: [54.0, 62.0],
      fairPriceBandUsd: [120, 165],
      fairEvBandUsdB: [2900, 4000],
      valuationVerdict: "fair",
      terminalRoicPct: 45.0,
      verdictSummary: "现价隐含预期落于第一性原理测算区间中部，赔率中性偏友好。",
    },
    variantPerception: {
      status: "edge",
      consensusView: "市场担忧云厂商 CapEx 增速放缓导致 2027 订单见顶。",
      firstPrinciplesReality: "推理 token 消耗呈指数级扩张，机架级互联锁死生态位。",
      mismatchMechanism: "单位算力功耗成本下降反而刺激总部署需求扩张。",
      confidenceNote: null,
    },
    killSwitches: [
      {
        id: "ks_1",
        condition: "四大云厂商合并 CapEx 指引同比转负",
        metric: "Hyperscaler CapEx YoY",
        threshold: "< 0% 连续两季",
        currentReading: "+42% YoY",
        status: "safe",
        targetNodeId: "n1",
        action: "若触发红线则下调数据中心柱至 B 级并复核仓位。",
        redTeamModel: "Claude Opus",
      },
    ],
    redTeamSummary: {
      isolatedContext: true,
      runnerMode: "subagent",
      model: "Claude Opus",
      horizonMonths: 12,
      fatalScenario: "定制 ASIC 替代加速叠加毛利率跌破 70%，引发估值倍数压缩。",
      topAttacks: ["【攻击 n1】自研芯片性价比在推理场景反超通用 GPU。"],
      reviewedAtUtc: "2026-02-26T18:00:00Z",
    },
    peerBenchmarks: [],
    logicChainRef: null,
    lineage: null,
    ...overrides,
  };
}

function makeLogicChain(): LogicChainView {
  return {
    schemaVersion: "logic-chain/v1",
    symbol: "NVDA",
    fiscalPeriod: "FY2026Q4",
    asOfDate: "2026-02-26",
    status: "published",
    nodes: [
      {
        id: "n1",
        column: "premise",
        title: "机架级算力密度提升",
        detail: "NVLink 域扩展带来集群吞吐非线性跃迁。",
        claimType: "fact",
        evidenceIds: ["ev1"],
        signalStatus: "bullish",
        currentReading: "72-GPU NVLink",
        threshold: null,
        cadence: "季度",
      },
      {
        id: "n2",
        column: "rerating",
        title: "估值维持溢价",
        detail: "ROIC 显著高于资本成本。",
        claimType: "calculation",
        evidenceIds: [],
        signalStatus: null,
        currentReading: null,
        threshold: null,
        cadence: null,
      },
    ],
    edges: [
      {
        source: "n1",
        target: "n2",
        lagQuarters: "2Q",
        sensitivity: "high",
        note: null,
      },
    ],
    killSwitchNodeLinks: { ks_1: "n1" },
    postMortemHistory: [],
    evidenceRefs: [
      {
        id: "ev1",
        claimType: "fact",
        sourceKind: "10-K",
        locator: "Item 7 · Data Center",
        quote: "Data center revenue grew 78% year over year.",
        sha256: "abc123",
        secStatus: "verified",
        reportId: null,
        url: null,
      },
    ],
  };
}

const DECORATIVE_EMOJIS = [
  "📐",
  "🫧",
  "⚖️",
  "🕸️",
  "🚨",
  "🎯",
  "🟩",
  "🟨",
  "🟧",
  "📈",
  "🌊",
  "🚀",
  "🔍",
];

describe("TickerGraphHeader", () => {
  it("renders app-header, mode tabs without emojis, quick-jump anchors in canvas mode, and tabular-nums selector", () => {
    const markup = renderToStaticMarkup(
      <TickerGraphHeader
        symbol="NVDA"
        availableSymbols={["NVDA", "MSFT"]}
        mode="canvas"
        hasThesis
        factOnlyMode={false}
        isRefreshing={false}
        bridgeAvailable
        schedulerRunning={false}
        backLabel="返回 Screener"
        onBack={vi.fn()}
        onSymbolChange={vi.fn()}
        onModeChange={vi.fn()}
        onToggleFactOnly={vi.fn()}
        onRefresh={vi.fn()}
        onOpenScheduler={vi.fn()}
      />,
    );

    expect(markup).toContain("app-header");
    expect(markup).toContain("Ticker Graph");
    expect(markup).toContain("tabular-nums");
    expect(markup).toContain("单标的图谱");
    expect(markup).toContain("主题横评");
    expect(markup).toContain("文档归档");
    expect(markup).toContain("估值预期");
    expect(markup).toContain("逻辑与红队");
    for (const emoji of DECORATIVE_EMOJIS) {
      expect(markup).not.toContain(emoji);
    }
  });

  it("omits the hurdle anchor button when hasHurdles is false", () => {
    const markup = renderToStaticMarkup(
      <TickerGraphHeader
        symbol="NVDA"
        availableSymbols={["NVDA"]}
        mode="canvas"
        hasThesis
        hasHurdles={false}
        factOnlyMode={false}
        isRefreshing={false}
        bridgeAvailable={false}
        schedulerRunning={false}
        backLabel="返回 Screener"
        onBack={vi.fn()}
        onSymbolChange={vi.fn()}
        onModeChange={vi.fn()}
        onToggleFactOnly={vi.fn()}
        onRefresh={vi.fn()}
        onOpenScheduler={vi.fn()}
      />,
    );

    expect(markup).toContain("估值预期");
    expect(markup).not.toContain("拆弹泳道");
  });
});

describe("TickerGraphHero", () => {
  it("renders flat divide-x metrics band, lineage strip without emojis, and draft review strip with tabular-nums", () => {
    const lineage: LineageFreshnessView = {
      earnings: { status: "fresh", label: "FY2026Q4", detail: "已核验" },
      analyst: { status: "fresh", label: "2026-02-27", detail: "同业最新" },
      narrative: { status: "stale", label: "2026-02-20", detail: "待刷新" },
      thesis: { status: "draft_pending", label: "v3", detail: "草稿待审" },
      staleReasons: [],
    };
    const draftDiff: DraftDiffSummaryView = {
      hasPublished: true,
      publishedPeriod: "FY2026Q3",
      draftPeriod: "FY2026Q4",
      tierChanged: false,
      publishedTier: "S",
      draftTier: "S",
      impliedCagrDeltaPct: 1.4,
      hurdleTransitions: [
        { challenge: "Blackwell 良率", fromStatus: "in_progress", toStatus: "cleared" },
      ],
      killSwitchCountDelta: 0,
    };

    const markup = renderToStaticMarkup(
      <TickerGraphHero
        symbol="NVDA"
        activeVersion="draft"
        thesis={makeThesis({
          status: "draft",
          keyMetricsSnapshot: {
            Revenue_Q4: "$127,577 M (+24.65% YoY)",
            Operating_Income_Q4: "$40,576 M (+29.93% YoY)",
            FCF_Q3_TTM: "-$9,065 M (Q3) / $60,800 M (TTM)",
            CapEx_Q4: "$51,355 M (+114.40% YoY)",
          },
        })}
        hasPublished
        hasDraft
        draftDiff={draftDiff}
        lineageFreshness={lineage}
        draftBusy={false}
        bridgeAvailable
        schedulerRunning={false}
        onVersionChange={vi.fn()}
        onTriggerDeduction={vi.fn()}
        onPromoteDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onJumpToDocuments={vi.fn()}
      />,
    );

    expect(markup).toContain("divide-x");
    expect(markup).toContain("待审自动推演草稿");
    expect(markup).toContain("Implied CAGR Δ +1.4%");
    expect(markup).toContain("数据血缘");
    expect(markup).toContain("tabular-nums");
    expect(markup).toContain("$127,577 M (+24.65% YoY)");
    expect(markup).toContain("-$9,065 M (Q3) / $60,800 M (TTM)");
    expect(markup).not.toContain("font-semibold text-slate-900 dark:text-slate-100 truncate");
    for (const emoji of ["🎙️", "📊", "🌊", "🧠", "⚡"]) {
      expect(markup).not.toContain(emoji);
    }
  });

  it("keeps lineage strip and one-click rerun trigger when thesis is null", () => {
    const lineage: LineageFreshnessView = {
      earnings: { status: "missing", label: "缺失", detail: "" },
      analyst: { status: "fresh", label: "2026-02-27", detail: "同业最新" },
      narrative: { status: "missing", label: "缺失", detail: "" },
      thesis: { status: "missing", label: "未编译", detail: "" },
      staleReasons: [],
    };

    const markup = renderToStaticMarkup(
      <TickerGraphHero
        symbol="NVDA"
        activeVersion="published"
        thesis={null}
        hasPublished={false}
        hasDraft={false}
        draftDiff={null}
        lineageFreshness={lineage}
        draftBusy={false}
        bridgeAvailable
        schedulerRunning={false}
        onVersionChange={vi.fn()}
        onTriggerDeduction={vi.fn()}
        onPromoteDraft={vi.fn()}
        onDiscardDraft={vi.fn()}
        onJumpToDocuments={vi.fn()}
      />,
    );

    expect(markup).toContain("尚未编译活体投研图谱");
    expect(markup).toContain("数据血缘");
    expect(markup).toContain("重推 NVDA 草稿");
  });
});

describe("HurdleSwimlaneMatrix", () => {
  it("strips raw square emojis and displays clean semantic status labels", () => {
    const markup = renderToStaticMarkup(
      <HurdleSwimlaneMatrix
        thesis={makeThesis()}
        summaries={[]}
        hasVerifiedSecFacts
        secVerificationStatus="verified"
      />,
    );

    expect(markup).toContain("攻克中");
    expect(markup).toContain("全面量产爬坡，毛利率守住 73.5%");
    expect(markup).not.toContain("🟩");
    expect(markup).not.toContain("🟨");
    expect(markup).not.toContain("🟧");
    expect(markup).not.toContain("🧭");
  });

  it("strips leading-space and mid-text square emojis cleanly", () => {
    const thesis = makeThesis({
      hurdleTrajectories: [
        {
          challenge: "产能爬坡",
          quarterlyProgress: {
            "2025Q4": " 🟩 已量产 🟨 观察",
          },
          finalStatus: "cleared",
          marketImplication: "产能约束解除",
        },
      ],
    });

    const markup = renderToStaticMarkup(
      <HurdleSwimlaneMatrix thesis={thesis} summaries={[]} hasVerifiedSecFacts />,
    );

    expect(markup).toContain("已量产 观察");
    expect(markup).not.toContain("🟩");
    expect(markup).not.toContain("🟨");
  });
});

describe("ThemeCompareView", () => {
  it("formats negative growthContributionPct without +- prefix and uses rose semantic color", () => {
    const groups: ThemeCompareGroup[] = [
      {
        thesisKey: "legacy_hardware",
        entries: [
          {
            symbol: "INTC",
            companyName: "Intel",
            fiscalPeriod: "2025Q4",
            status: "published",
            thesisName: "传统客户端 CPU",
            tier: "C",
            trend: "decelerating",
            revenueSharePct: 55.0,
            expectedGrowthPct: -8.2,
            growthContributionPct: -4.5,
            tierHistoryPath: "B -> C",
            coreHypothesis: "PC 换机周期疲软压制出货。",
            hurdleClearedCount: 0,
            hurdleTotalCount: 2,
          },
        ],
      },
    ];

    const markup = renderToStaticMarkup(
      <ThemeCompareView groups={groups} onSelectSymbol={vi.fn()} />,
    );

    expect(markup).toContain("-4.5%");
    expect(markup).not.toContain("+-4.5%");
    expect(markup).toContain("text-rose-600");
    expect(markup).toContain('<button type="button"');
    expect(markup).toContain("tabular-nums");
    expect(markup).not.toContain("⚖️");
    expect(markup).not.toContain("⬇️");
  });
});

describe("ImpliedBarAndBubbles & LogicChainDag", () => {
  it("renders zero decorative emojis and preserves tabular-nums", () => {
    const thesis = makeThesis();
    const logicChain = makeLogicChain();

    const valuationMarkup = renderToStaticMarkup(<ImpliedBarAndBubbles thesis={thesis} />);
    const dagMarkup = renderToStaticMarkup(
      <LogicChainDag thesis={thesis} logicChain={logicChain} factOnlyMode={false} />,
    );

    expect(valuationMarkup).toContain("tabular-nums");
    expect(dagMarkup).toContain("tabular-nums");
    expect(dagMarkup).toContain("锚定节点: 机架级算力密度提升");
    for (const emoji of DECORATIVE_EMOJIS) {
      expect(valuationMarkup).not.toContain(emoji);
      expect(dagMarkup).not.toContain(emoji);
    }
  });
});
