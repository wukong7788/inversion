import { Fragment, useState } from "react";
import { cn } from "~/lib/utils";
import { PIPELINE_LABEL_MAP, formatRunStatusLabel } from "./constants";

const DEFAULT_COLLAPSED_ROWS = 8;

const STEP_SHORT_LABEL_MAP: Record<SchedulerPipelineName, string> = {
  earnings_watch: "财报",
  analyst_benchmark: "对决",
  narrative_pulse: "叙事",
  thesis_deduction: "推演",
};

function stepNodeAppearance(status: SchedulerStepStatus): {
  pillClass: string;
  symbolTag: string;
  titleHint: string;
} {
  switch (status) {
    case "running":
      return {
        pillClass:
          "border-cyan-500/70 bg-cyan-500/12 text-cyan-800 dark:border-cyan-400/70 dark:bg-cyan-500/15 dark:text-cyan-200 ring-2 ring-cyan-500/20 shadow-[0_0_12px_rgba(6,182,212,0.28)] font-semibold",
        symbolTag: "执行中",
        titleHint: "正在执行当前步骤",
      };
    case "completed":
      return {
        pillClass:
          "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-300 font-medium",
        symbolTag: "完成",
        titleHint: "该步骤已完成",
      };
    case "skipped":
      return {
        pillClass:
          "border-dashed border-slate-300/80 bg-slate-50/60 text-slate-400 dark:border-slate-700/80 dark:bg-slate-900/40 dark:text-slate-500",
        symbolTag: "跳过",
        titleHint: "已有最新数据，智能跳过",
      };
    case "deferred":
      return {
        pillClass:
          "border-dashed border-amber-400/60 bg-amber-50/50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-950/20 dark:text-amber-300",
        symbolTag: "顺延",
        titleHint: "超出单次处理上限，顺延至下次",
      };
    case "failed":
      return {
        pillClass:
          "border-rose-500/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/50 dark:bg-rose-500/15 dark:text-rose-300 font-medium",
        symbolTag: "失败",
        titleHint: "该步骤执行失败，详情请查看日志",
      };
    case "cancelled":
      return {
        pillClass:
          "border-slate-200/80 bg-slate-50/40 text-slate-400 line-through dark:border-slate-800 dark:bg-slate-900/30 dark:text-slate-500",
        symbolTag: "中止",
        titleHint: "任务已停止",
      };
    case "queued":
      return {
        pillClass:
          "border-slate-300/80 bg-white/70 text-slate-500 dark:border-slate-700/80 dark:bg-slate-950/40 dark:text-slate-400",
        symbolTag: "待跑",
        titleHint: "已加入队列，等待并发槽位",
      };
    default:
      return {
        pillClass:
          "border-slate-200/80 bg-transparent text-slate-400 dark:border-slate-800/90 dark:text-slate-500",
        symbolTag: "检测",
        titleHint: "等待增量检测结果",
      };
  }
}

function connectorClass(left: SchedulerStepStatus, right: SchedulerStepStatus): string {
  if (left === "completed" && right === "running") {
    return "bg-gradient-to-r from-emerald-500/80 to-cyan-400 shadow-[0_0_8px_rgba(6,182,212,0.35)]";
  }
  if (left === "completed" && (right === "completed" || right === "skipped")) {
    return "bg-emerald-500/65 dark:bg-emerald-400/60";
  }
  if (left === "running") {
    return "bg-cyan-400/70";
  }
  if (left === "failed") {
    return "bg-rose-400/50";
  }
  return "bg-slate-200/80 dark:bg-slate-800";
}

function rowBadgeTone(
  steps: Partial<Record<SchedulerPipelineName, SchedulerStepStatus>>,
  pipelines: SchedulerPipelineName[],
): string {
  const vals = pipelines.map((p) => steps[p] ?? "pending");
  if (vals.includes("running")) {
    return "border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-cyan-200";
  }
  if (vals.includes("failed")) {
    return "border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  }
  if (
    vals.some((v) => v === "completed") &&
    vals.every((v) => v === "completed" || v === "skipped")
  ) {
    return "border-emerald-500/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  return "border-slate-200/80 bg-slate-50/70 text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300";
}

export function PipelineProgressBoard({
  mode,
  runId,
  phase,
  status,
  dryRun = false,
  pipelines,
  symbolStates,
  onOpenLogs,
  onDismiss,
}: {
  mode: "live" | "recent";
  runId: string;
  phase?: string;
  status?: string;
  dryRun?: boolean;
  pipelines: SchedulerPipelineName[];
  symbolStates: SchedulerSymbolPipelineStates;
  onOpenLogs?: () => void;
  onDismiss?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const allSymbols = Object.keys(symbolStates);
  if (allSymbols.length === 0 || pipelines.length === 0) return null;

  const hasOverflow = allSymbols.length > DEFAULT_COLLAPSED_ROWS;
  const visibleSymbols =
    !hasOverflow || expanded
      ? allSymbols
      : (() => {
          const initial = allSymbols.slice(0, DEFAULT_COLLAPSED_ROWS);
          const initialSet = new Set(initial);
          for (const sym of allSymbols.slice(DEFAULT_COLLAPSED_ROWS)) {
            const steps = symbolStates[sym] ?? {};
            if (pipelines.some((p) => steps[p] === "running")) {
              if (!initialSet.has(sym)) {
                initial.push(sym);
                initialSet.add(sym);
              }
            }
          }
          return initial;
        })();

  const statusText =
    mode === "live"
      ? phase === "detecting"
        ? "正在增量检测待更新标的…"
        : phase === "cancelling"
          ? "正在停止当前流水线…"
          : "实时执行点亮中"
      : dryRun
        ? "最近一次检测试跑 (Dry Run)"
        : `最近执行 · ${formatRunStatusLabel(status || "completed")}`;

  return (
    <div
      data-run-id={runId}
      className="mt-3 rounded-xl border bg-slate-50/60 dark:bg-slate-950/40 divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
      style={{ borderColor: "var(--shell-border)" }}
    >
      {/* Header */}
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 font-medium",
              mode === "live"
                ? "text-cyan-700 dark:text-cyan-300"
                : status === "partial_error" || status === "error"
                  ? "text-rose-700 dark:text-rose-300"
                  : "text-slate-600 dark:text-slate-300",
            )}
          >
            {mode === "live" ? (
              <span className="relative flex size-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-cyan-500" />
              </span>
            ) : (
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  status === "partial_error" || status === "error"
                    ? "bg-rose-500"
                    : status === "cancelled"
                      ? "bg-amber-500"
                      : "bg-emerald-500",
                )}
              />
            )}
            <span>{statusText}</span>
          </span>

          <div className="hidden sm:flex items-center gap-2.5 text-slate-400 dark:text-slate-500">
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-cyan-500" />
              执行中
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              已完成
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-slate-400" />
              智能跳过
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-rose-500" />
              失败
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {onOpenLogs && (
            <button
              type="button"
              onClick={onOpenLogs}
              className="font-medium text-cyan-700 hover:underline dark:text-cyan-300 cursor-pointer"
            >
              查看日志 →
            </button>
          )}
          {mode === "recent" && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              收起
            </button>
          )}
        </div>
      </div>

      {/* Per-symbol tracks */}
      <div className="px-4 py-2.5 space-y-2">
        {visibleSymbols.map((sym) => {
          const steps = symbolStates[sym] ?? {};
          const rowRunning = pipelines.some((p) => steps[p] === "running");
          return (
            <div key={sym} className="flex items-center gap-3">
              <span
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-mono tabular-nums font-semibold min-w-20 max-w-32 shrink-0 transition-colors",
                  rowBadgeTone(steps, pipelines),
                )}
              >
                {rowRunning && (
                  <span className="size-1.5 rounded-full bg-cyan-500 animate-pulse shrink-0" />
                )}
                <span className="truncate">{sym}</span>
              </span>

              <div className="flex flex-1 items-center gap-1.5 min-w-0 overflow-x-auto py-0.5">
                {pipelines.map((pipe, idx) => {
                  const st: SchedulerStepStatus = steps[pipe] ?? "pending";
                  const { pillClass, symbolTag, titleHint } = stepNodeAppearance(st);
                  const nextPipe = pipelines[idx + 1];
                  const nextSt: SchedulerStepStatus = nextPipe
                    ? (steps[nextPipe] ?? "pending")
                    : "pending";
                  return (
                    <Fragment key={pipe}>
                      <div
                        title={`${sym} · ${PIPELINE_LABEL_MAP[pipe]}：${symbolTag}（${titleHint}）`}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] shrink-0 transition-all duration-200",
                          pillClass,
                        )}
                      >
                        {st === "running" && (
                          <span className="relative flex size-1.5 shrink-0">
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                            <span className="relative inline-flex size-1.5 rounded-full bg-cyan-500" />
                          </span>
                        )}
                        {st === "completed" && <span className="text-[10px] leading-none">✓</span>}
                        {st === "failed" && <span className="text-[10px] leading-none">✕</span>}
                        {st === "queued" || st === "pending" ? (
                          <span className="text-[9px] leading-none opacity-65">○</span>
                        ) : null}
                        <span>{STEP_SHORT_LABEL_MAP[pipe]}</span>
                        {(st === "skipped" || st === "deferred" || st === "running") && (
                          <span className="text-[10px] opacity-80">· {symbolTag}</span>
                        )}
                      </div>

                      {idx < pipelines.length - 1 && (
                        <div
                          aria-hidden="true"
                          className={cn(
                            "h-[2px] flex-1 min-w-3 rounded-full transition-colors duration-300",
                            connectorClass(st, nextSt),
                          )}
                        />
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          );
        })}

        {hasOverflow && (
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="text-[11px] text-slate-500 hover:text-cyan-700 dark:text-slate-400 dark:hover:text-cyan-300 cursor-pointer"
            >
              {expanded ? "收起部分标的" : `展开全部 (${allSymbols.length} 只)`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
