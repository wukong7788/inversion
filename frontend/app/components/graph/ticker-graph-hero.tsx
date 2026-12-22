import { useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import type {
  DraftDiffSummaryView,
  GraphVersionView,
  LineageFreshnessView,
  LineageNodeState,
  ThesisContractView,
} from "./types";

const BASE_METRIC_LABELS: Record<string, string> = {
  Revenue: "营收",
  Operating_Income: "营业利润",
  Net_Income: "净利润",
  Gross_Profit: "毛利润",
  CapEx: "CapEx",
  FCF: "自由现金流",
  Google_Cloud: "云业务",
  Google_Search: "搜索广告",
};

function formatSnapshotMetricLabel(rawKey: string): string {
  if (rawKey === "FCF_Q3_TTM") return "自由现金流 (Q3/TTM)";
  const qTtm = rawKey.match(/^(.+?)_(Q[1-4])_TTM$/i);
  if (qTtm) {
    const base = BASE_METRIC_LABELS[qTtm[1]] ?? qTtm[1].replaceAll("_", " ");
    return `${base} (${qTtm[2].toUpperCase()}/TTM)`;
  }
  const qOnly = rawKey.match(/^(.+?)_(Q[1-4])$/i);
  if (qOnly) {
    const base = BASE_METRIC_LABELS[qOnly[1]] ?? qOnly[1].replaceAll("_", " ");
    return `${qOnly[2].toUpperCase()} ${base}`;
  }
  const ttmOnly = rawKey.match(/^(.+?)_TTM$/i);
  if (ttmOnly) {
    const base = BASE_METRIC_LABELS[ttmOnly[1]] ?? ttmOnly[1].replaceAll("_", " ");
    return `${base} (TTM)`;
  }
  return BASE_METRIC_LABELS[rawKey] ?? rawKey.replaceAll("_", " ");
}

function lineageDotClass(status: LineageNodeState["status"]): string {
  switch (status) {
    case "fresh":
      return "bg-emerald-500";
    case "draft_pending":
    case "stale":
      return "bg-amber-500";
    default:
      return "bg-slate-400";
  }
}

export function TickerGraphHero({
  symbol,
  activeVersion,
  thesis,
  hasPublished,
  hasDraft,
  draftDiff,
  lineageFreshness,
  draftBusy,
  bridgeAvailable,
  schedulerRunning,
  onVersionChange,
  onTriggerDeduction,
  onPromoteDraft,
  onDiscardDraft,
  onJumpToDocuments,
}: {
  symbol: string;
  activeVersion: GraphVersionView;
  thesis: ThesisContractView | null;
  hasPublished: boolean;
  hasDraft: boolean;
  draftDiff: DraftDiffSummaryView | null;
  lineageFreshness: LineageFreshnessView;
  draftBusy: boolean;
  bridgeAvailable: boolean;
  schedulerRunning: boolean;
  onVersionChange: (version: GraphVersionView) => void;
  onTriggerDeduction: () => void;
  onPromoteDraft: () => void;
  onDiscardDraft: () => void;
  onJumpToDocuments: (tag: "earnings" | "analyst" | "thesis") => void;
}) {
  const [confirmAction, setConfirmAction] = useState<"promote" | "discard" | null>(null);
  const [confirmRerun, setConfirmRerun] = useState(false);

  useEffect(() => {
    setConfirmAction(null);
    setConfirmRerun(false);
  }, [symbol, activeVersion]);

  useEffect(() => {
    if (schedulerRunning) {
      setConfirmRerun(false);
    }
  }, [schedulerRunning]);

  useEffect(() => {
    if ((!confirmRerun && !confirmAction) || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setConfirmRerun(false);
        if (!draftBusy) {
          setConfirmAction(null);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [confirmRerun, confirmAction, draftBusy]);

  const metricsEntries = thesis ? Object.entries(thesis.keyMetricsSnapshot).slice(0, 6) : [];

  return (
    <div className="space-y-4">
      {hasDraft && draftDiff && (
        <section
          aria-label="草稿审阅与发布"
          className="rounded-2xl border border-amber-400/50 bg-amber-50/70 dark:border-amber-500/40 dark:bg-amber-950/25 overflow-hidden divide-y divide-amber-300/50 dark:divide-amber-700/40"
        >
          <div className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-amber-950 dark:text-amber-100">
              <span className="inline-block size-2 rounded-full bg-amber-500 shrink-0" />
              <span className="font-semibold">待审自动推演草稿</span>
              <span className="text-amber-800/80 dark:text-amber-200/80">·</span>
              <span className="font-mono tabular-nums">
                {draftDiff.hasPublished
                  ? `已发布 (${draftDiff.publishedPeriod}) → 草稿 (${draftDiff.draftPeriod})`
                  : `新标的草稿 (${draftDiff.draftPeriod})`}
              </span>
              {draftDiff.impliedCagrDeltaPct !== null && (
                <>
                  <span className="text-amber-800/80 dark:text-amber-200/80">·</span>
                  <span className="font-mono tabular-nums text-amber-900 dark:text-amber-200">
                    Implied CAGR Δ {draftDiff.impliedCagrDeltaPct >= 0 ? "+" : ""}
                    {draftDiff.impliedCagrDeltaPct}%
                  </span>
                </>
              )}
              {draftDiff.hurdleTransitions.length > 0 && (
                <>
                  <span className="text-amber-800/80 dark:text-amber-200/80">·</span>
                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                    {draftDiff.hurdleTransitions.length} 项关卡跃迁
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasPublished && (
                <div className="inline-flex items-center p-0.5 rounded-xl border border-amber-300/70 bg-white/60 dark:border-amber-700/60 dark:bg-slate-900/50">
                  <button
                    type="button"
                    aria-pressed={activeVersion === "draft"}
                    onClick={() => onVersionChange("draft")}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                      activeVersion === "draft"
                        ? "bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200/80 dark:bg-cyan-500/20 dark:text-cyan-300 dark:ring-cyan-500/40"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100",
                    )}
                  >
                    预览草稿
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeVersion === "published"}
                    onClick={() => onVersionChange("published")}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                      activeVersion === "published"
                        ? "bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200/80 dark:bg-cyan-500/20 dark:text-cyan-300 dark:ring-cyan-500/40"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100",
                    )}
                  >
                    已发布基线
                  </button>
                </div>
              )}

              <Button
                type="button"
                size="sm"
                disabled={draftBusy}
                onClick={() => setConfirmAction("promote")}
                className="h-7 px-3 text-xs"
              >
                批准发布草稿
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={draftBusy}
                onClick={() => setConfirmAction("discard")}
                className="h-7 px-3 text-xs border-rose-500/50 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
              >
                放弃草稿
              </Button>
            </div>
          </div>

          {confirmAction && (
            <div className="px-6 py-3 bg-white/75 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-700 dark:text-slate-200">
                {confirmAction === "promote"
                  ? `确认将 ${symbol} (${draftDiff.draftPeriod}) 草稿晋升为正式已发布图谱？旧季度快照保留在 history.json 中。`
                  : `确认永久删除 ${symbol} (${draftDiff.draftPeriod}) 待审草稿？此操作不可撤销，已发布版本不受影响。`}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant={confirmAction === "discard" ? "outline" : "default"}
                  disabled={draftBusy}
                  onClick={() => {
                    const act = confirmAction;
                    setConfirmAction(null);
                    if (act === "promote") onPromoteDraft();
                    else onDiscardDraft();
                  }}
                  className={cn(
                    "h-7 px-3 text-xs",
                    confirmAction === "discard" &&
                      "border-rose-500/60 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300",
                  )}
                >
                  {draftBusy ? "处理中…" : "确认执行"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={draftBusy}
                  onClick={() => setConfirmAction(null)}
                  className="h-7 px-2.5 text-xs"
                >
                  取消
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      <section
        aria-label="标的投研综述"
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
        style={{ borderColor: "var(--shell-border)" }}
      >
        {/* Row 1: Identity & One-Liner */}
        <div className="px-6 py-5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-slate-50">
                {symbol}
              </span>
              {thesis ? (
                <>
                  <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
                    {thesis.companyName} ·{" "}
                    <span className="font-mono tabular-nums">{thesis.fiscalPeriod}</span>
                  </span>
                  <Badge variant="default" className="text-[11px] font-semibold">
                    {thesis.badge}
                  </Badge>
                  {thesis.variantPerception && (
                    <Badge
                      variant={thesis.variantPerception.status === "edge" ? "success" : "secondary"}
                      className="font-mono tabular-nums text-[11px]"
                    >
                      {thesis.variantPerception.status === "edge"
                        ? "EDGE · 预期差成立"
                        : "NO_EDGE · 共识充分计价"}
                    </Badge>
                  )}
                  {thesis.status === "draft" && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                      <span className="inline-block size-1.5 rounded-full bg-amber-500" />
                      <span>草稿预览中</span>
                    </span>
                  )}
                </>
              ) : (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  尚未编译活体投研图谱
                </span>
              )}
            </div>

            {bridgeAvailable && !schedulerRunning && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setConfirmRerun(true)}
                className="h-7 px-3 text-xs shrink-0"
              >
                重推 {symbol} 草稿
              </Button>
            )}
          </div>

          {thesis && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-4xl">
              {thesis.oneLiner}
            </p>
          )}
        </div>

        {/* Row 1b: Rerun Inline Confirmation Strip */}
        {confirmRerun && !schedulerRunning && (
          <div className="px-6 py-3 bg-amber-50/60 dark:bg-amber-950/25 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-amber-950 dark:text-amber-100">
              重新推演 <span className="font-mono font-semibold">{symbol}</span>{" "}
              草稿，结果将写入待审草稿队列，不会覆盖当前已发布图谱。
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setConfirmRerun(false);
                  onTriggerDeduction();
                }}
                className="h-7 px-3 text-xs"
              >
                确认启动
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirmRerun(false)}
                className="h-7 px-2.5 text-xs"
              >
                取消
              </Button>
            </div>
          </div>
        )}

        {/* Row 2: Flat Key Metrics Band */}
        {metricsEntries.length > 0 && (
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {[metricsEntries.slice(0, 3), metricsEntries.slice(3, 6)]
              .filter((row) => row.length > 0)
              .map((row, rowIdx) => (
                <div
                  key={rowIdx}
                  className={cn(
                    "grid divide-y sm:divide-y-0 sm:divide-x divide-slate-200/70 dark:divide-slate-800/70",
                    row.length === 1
                      ? "grid-cols-1"
                      : row.length === 2
                        ? "grid-cols-1 sm:grid-cols-2"
                        : "grid-cols-1 sm:grid-cols-3",
                  )}
                >
                  {row.map(([key, val]) => (
                    <div key={key} className="px-6 py-3.5 space-y-1 min-w-0">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {formatSnapshotMetricLabel(key)}
                      </div>
                      <div className="font-mono tabular-nums text-[13px] font-semibold text-slate-900 dark:text-slate-100 leading-snug break-words">
                        {val}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
          </div>
        )}

        {/* Row 3: Flat Lineage Freshness Strip */}
        <div className="px-6 py-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 mr-1">
            数据血缘
          </span>
          <button
            type="button"
            onClick={() => onJumpToDocuments("earnings")}
            className="inline-flex items-center gap-1.5 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors cursor-pointer"
          >
            <span
              className={cn(
                "inline-block size-1.5 rounded-full shrink-0",
                lineageDotClass(lineageFreshness.earnings.status),
              )}
            />
            <span className="font-medium">Earnings</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {lineageFreshness.earnings.label}
              {lineageFreshness.earnings.detail ? ` · ${lineageFreshness.earnings.detail}` : ""}
            </span>
          </button>
          <span className="text-slate-300 dark:text-slate-600">→</span>
          <button
            type="button"
            onClick={() => onJumpToDocuments("analyst")}
            className="inline-flex items-center gap-1.5 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors cursor-pointer"
          >
            <span
              className={cn(
                "inline-block size-1.5 rounded-full shrink-0",
                lineageDotClass(lineageFreshness.analyst.status),
              )}
            />
            <span className="font-medium">Analyst</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {lineageFreshness.analyst.label}
            </span>
          </button>
          <span className="text-slate-300 dark:text-slate-600">→</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                "inline-block size-1.5 rounded-full shrink-0",
                lineageDotClass(lineageFreshness.narrative.status),
              )}
            />
            <span className="font-medium">Narrative</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {lineageFreshness.narrative.label}
              {lineageFreshness.narrative.detail ? ` · ${lineageFreshness.narrative.detail}` : ""}
            </span>
          </span>
          <span className="text-slate-300 dark:text-slate-600">→</span>
          <button
            type="button"
            onClick={() => onJumpToDocuments("thesis")}
            className="inline-flex items-center gap-1.5 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors cursor-pointer"
          >
            <span
              className={cn(
                "inline-block size-1.5 rounded-full shrink-0",
                lineageDotClass(lineageFreshness.thesis.status),
              )}
            />
            <span className="font-medium">Thesis</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
              {lineageFreshness.thesis.label}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
