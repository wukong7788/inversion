import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";
import {
  ALL_PIPELINES,
  deriveFallbackActiveRunBoard,
  mergeSchedulerSettings,
  parseMaxConcurrency,
  parseSchedulerActiveRun,
  parseSchedulerRunRecord,
  parseSymbolPipelineStates,
} from "~/components/schedule/constants";
import { PipelineProgressBoard } from "~/components/schedule/pipeline-progress-board";
import ScheduleRoute from "~/routes/schedule";
import type { PendingGraphDraftItem } from "~/utils/graph-draft.server";

const SAMPLE_DRAFT: PendingGraphDraftItem = {
  symbol: "NVDA",
  companyName: "NVIDIA Corp.",
  fiscalPeriod: "2026Q3",
  asOfDate: "2026-12-20",
  compiledAtUtc: "2026-12-20T10:00:00Z",
  schemaVersion: "v3",
  compositeTier: "A",
  badge: "A · 稳健",
  oneLiner: "Data center compute demand remains ahead of supply.",
  variantStatus: "edge",
  hasPublished: true,
  hasLogicChainDraft: true,
  diff: {
    hasPublished: true,
    publishedPeriod: "2026Q2",
    draftPeriod: "2026Q3",
    tierChanged: false,
    publishedTier: "A",
    draftTier: "A",
    impliedCagrDeltaPct: 1.5,
    hurdleTransitions: [],
    killSwitchCountDelta: 0,
  },
  canPromote: true,
  validationError: null,
};

function renderScheduleAt(url: string) {
  const loaderPayload = {
    starred: ["NVDA", "GOOGL"],
    groups: [{ name: "Mag 7", symbols: ["AAPL", "MSFT", "NVDA"] }],
    allSymbols: ["AAPL", "GOOGL", "MSFT", "NVDA"],
    knownSymbols: ["AAPL", "GOOGL", "MSFT", "NVDA"],
    initialSymbol: null,
    pendingDrafts: [SAMPLE_DRAFT],
  };

  const Stub = createRoutesStub([
    {
      id: "schedule",
      path: "/schedule",
      loader: () => loaderPayload,
      Component: ScheduleRoute as never,
    },
  ]);

  return renderToStaticMarkup(
    <Stub
      initialEntries={[url]}
      hydrationData={{
        loaderData: {
          schedule: loaderPayload,
        },
      }}
    />,
  );
}

describe("ScheduleRoute DESIGN.md SSR layout", () => {
  it("renders the default run tab with segmented scope controls, pipeline pills, smartSkip toggle, and 4 tabs", () => {
    const html = renderScheduleAt("/schedule");
    expect(html).toContain("执行与记录");
    expect(html).toContain("运行日志");
    expect(html).toContain("待发布草稿");
    expect(html).toContain("定时策略");
    expect(html).toContain("星标 (2)");
    expect(html).toContain("全部 (4)");
    expect(html).toContain("分组 (1)");
    expect(html).toContain("单标的");
    expect(html).toContain("财报基石");
    expect(html).toContain("智能跳过已有最新数据");
    expect(html).toContain("并行 Agent 数");
    expect(html).toContain("2（推荐）");
    expect(html).toContain("前往批量审阅");
    expect(html).toContain("最近运行记录");
  });

  it("renders the logs tab with run selector, filter pills, and log viewport", () => {
    const html = renderScheduleAt("/schedule?tab=logs");
    expect(html).toContain("运行日志");
    expect(html).toContain("选择运行批次");
    expect(html).toContain("刷新日志");
    expect(html).toContain("智能跳过");
    expect(html).toContain("错误与告警");
  });

  it("renders the drafts tab with batch approval controls and draft summary", () => {
    const html = renderScheduleAt("/schedule?tab=drafts");
    expect(html).toContain("全选可发布 (1)");
    expect(html).toContain("批量批准发布");
    expect(html).toContain("NVDA");
    expect(html).toContain("对比 2026Q2 → 2026Q3");
    expect(html).toContain("CAGR Δ +1.5%");
    expect(html).toContain("预览");
  });

  it("renders the config tab with progressive disclosure and per-track manual run buttons", () => {
    const html = renderScheduleAt("/schedule?tab=config");
    expect(html).toContain("定时调度策略");
    expect(html).toContain("全局执行规则");
    expect(html).toContain("并行 Agent 数");
    expect(html).toContain("流水线轨道");
    expect(html).toContain("财报基石 · Earnings");
    expect(html).toContain("逻辑推演草稿 · Thesis Stage 0–5");
    expect(html).toContain("手动运行 财报基石 · Earnings");
    expect(html).toContain("手动运行 逻辑推演草稿");
    expect(html).toContain("高级");
    expect(html).not.toContain("红队独立模型");
  });

  it("validates maxConcurrency bounds strictly in parseMaxConcurrency and mergeSchedulerSettings", () => {
    expect(parseMaxConcurrency(1)).toBe(1);
    expect(parseMaxConcurrency(4)).toBe(4);
    expect(parseMaxConcurrency("3")).toBe(3);
    for (const invalid of [0, 5, 1.5, true, "1e2", "-1", null, undefined, {}]) {
      expect(parseMaxConcurrency(invalid)).toBeNull();
      expect(mergeSchedulerSettings({ maxConcurrency: invalid }).maxConcurrency).toBe(2);
    }
    expect(mergeSchedulerSettings({ maxConcurrency: 3 }).maxConcurrency).toBe(3);
    expect(mergeSchedulerSettings({ maxConcurrency: "4" }).maxConcurrency).toBe(4);
  });

  it("parses symbolPipelineStates safely and renders PipelineProgressBoard SSR view", () => {
    expect(parseSymbolPipelineStates(null)).toBeUndefined();
    const parsed = parseSymbolPipelineStates({
      nvda: { earnings_watch: "running", bad_pipe: "completed", narrative_pulse: "invalid_status" },
      "../evil": { earnings_watch: "completed" },
      GOOGL: { earnings_watch: "completed", narrative_pulse: "skipped" },
    });
    expect(parsed).toEqual({
      NVDA: { earnings_watch: "running" },
      GOOGL: { earnings_watch: "completed", narrative_pulse: "skipped" },
    });

    const activeRun = parseSchedulerActiveRun({
      runId: "sched_1",
      startedAt: "2026-12-22T05:00:00Z",
      phase: "running_earnings_watch",
      pipelines: ["earnings_watch", "narrative_pulse"],
      symbolPipelineStates: parsed,
    });
    expect(activeRun?.pipelines).toEqual(["earnings_watch", "narrative_pulse"]);
    expect(activeRun?.symbolPipelineStates?.NVDA?.earnings_watch).toBe("running");

    const record = parseSchedulerRunRecord({
      runId: "sched_1",
      startedAt: "2026-12-22T05:00:00Z",
      status: "completed",
      symbolPipelineStates: {
        NVDA: { earnings_watch: "completed", narrative_pulse: "completed" },
      },
    });
    expect(record?.symbolPipelineStates?.NVDA?.narrative_pulse).toBe("completed");

    const html = renderToStaticMarkup(
      <PipelineProgressBoard
        mode="live"
        runId="sched_1"
        phase="running_earnings_watch"
        pipelines={["earnings_watch", "narrative_pulse"]}
        symbolStates={{
          NVDA: { earnings_watch: "running", narrative_pulse: "queued" },
          GOOGL: { earnings_watch: "completed", narrative_pulse: "skipped" },
          MSFT: { earnings_watch: "failed", narrative_pulse: "pending" },
        }}
      />,
    );
    expect(html).toContain("实时执行点亮中");
    expect(html).toContain("NVDA");
    expect(html).toContain("GOOGL");
    expect(html).toContain("MSFT");
    expect(html).toContain("跳过");
    expect(html).toContain("执行中");
  });

  it("derives accurate symbol and step illumination from activeRun.scope and logs without leaking starred preview symbols", () => {
    const activeRun: SchedulerActiveRun = {
      runId: "sched_amd_live",
      trigger: "manual",
      dryRun: false,
      scope: { type: "symbol", groupName: "", symbol: "AMD", label: "单标的: AMD" },
      startedAt: "2026-12-22T05:30:00Z",
      phase: "running_thesis_deduction",
      currentSymbol: "AMD",
      processedCount: 3,
      totalDue: 4,
    };
    const logs: SchedulerLogEntry[] = [
      {
        id: "1",
        runId: "sched_amd_live",
        timestamp: "2026-12-22T05:30:01Z",
        level: "info",
        pipeline: null,
        symbol: null,
        message:
          "正在检测待更新标的（轨道：earnings_watch, analyst_benchmark, narrative_pulse, thesis_deduction）...",
        detail: null,
      },
      {
        id: "2",
        runId: "sched_amd_live",
        timestamp: "2026-12-22T05:30:05Z",
        level: "success",
        pipeline: "earnings_watch",
        symbol: "AMD",
        message: "完成 AMD",
        detail: null,
      },
      {
        id: "3",
        runId: "sched_amd_live",
        timestamp: "2026-12-22T05:30:06Z",
        level: "skip",
        pipeline: "analyst_benchmark",
        symbol: "AMD",
        message: "智能跳过 AMD（已有最新同业报告）",
        detail: null,
      },
      {
        id: "4",
        runId: "sched_amd_live",
        timestamp: "2026-12-22T05:30:20Z",
        level: "success",
        pipeline: "narrative_pulse",
        symbol: "AMD",
        message: "完成 AMD",
        detail: null,
      },
      {
        id: "5",
        runId: "sched_amd_live",
        timestamp: "2026-12-22T05:30:21Z",
        level: "info",
        pipeline: "thesis_deduction",
        symbol: "AMD",
        message: "开始执行 AMD",
        detail: null,
      },
    ];

    const withLogs = deriveFallbackActiveRunBoard({
      activeRun,
      logEntries: logs,
      starred: ["GOOGL", "NVDA"],
      allSymbols: ["GOOGL", "NVDA", "AMD"],
      groups: [],
      selectedPipelines: ALL_PIPELINES,
    });
    expect(withLogs?.pipelines).toEqual(ALL_PIPELINES);
    expect(Object.keys(withLogs?.symbolStates ?? {})).toEqual(["AMD"]);
    expect(withLogs?.symbolStates.AMD).toEqual({
      earnings_watch: "completed",
      analyst_benchmark: "skipped",
      narrative_pulse: "completed",
      thesis_deduction: "running",
    });

    const withoutLogs = deriveFallbackActiveRunBoard({
      activeRun: { ...activeRun, pipelines: undefined },
      logEntries: [],
      starred: ["GOOGL", "NVDA"],
      allSymbols: ["GOOGL", "NVDA", "AMD"],
      groups: [],
      selectedPipelines: ALL_PIPELINES,
    });
    expect(Object.keys(withoutLogs?.symbolStates ?? {})).toEqual(["AMD"]);
    expect(withoutLogs?.symbolStates.AMD?.thesis_deduction).toBe("running");

    // Never overwrite terminal completed/failed/skipped states back to running when currentSymbol overlaps,
    // and map warn "超出单次上限" logs to "deferred".
    const terminalProtected = deriveFallbackActiveRunBoard({
      activeRun: {
        ...activeRun,
        pipelines: undefined,
        phase: "running_earnings_watch",
        currentSymbol: "AMD, NVDA",
      },
      logEntries: [
        {
          id: "t1",
          runId: "sched_amd_live",
          timestamp: "2026-12-22T05:30:02Z",
          level: "success",
          pipeline: "earnings_watch",
          symbol: "AMD",
          message: "完成 AMD",
          detail: null,
        },
        {
          id: "t2",
          runId: "sched_amd_live",
          timestamp: "2026-12-22T05:30:03Z",
          level: "warn",
          pipeline: "earnings_watch",
          symbol: "NVDA",
          message: "超出单次上限 (1)，暂延后 NVDA",
          detail: null,
        },
      ],
      starred: [],
      allSymbols: ["AMD", "NVDA"],
      groups: [],
      selectedPipelines: ["earnings_watch"],
    });
    expect(terminalProtected?.symbolStates.AMD?.earnings_watch).toBe("completed");
    expect(terminalProtected?.symbolStates.NVDA?.earnings_watch).toBe("deferred");

    // Deduplicates and canonically orders pipelines in activeRun & record parsers
    const dedupActive = parseSchedulerActiveRun({
      ...activeRun,
      pipelines: ["earnings_watch", "earnings_watch", "narrative_pulse"],
    });
    expect(dedupActive?.pipelines).toEqual(["earnings_watch", "narrative_pulse"]);
    const dedupRecord = parseSchedulerRunRecord({
      runId: "sched_dedup",
      startedAt: "2026-12-22T05:30:00Z",
      status: "completed",
      pipelines: ["thesis_deduction", "earnings_watch", "thesis_deduction"],
    });
    expect(dedupRecord?.pipelines).toEqual(["earnings_watch", "thesis_deduction"]);
  });
});
