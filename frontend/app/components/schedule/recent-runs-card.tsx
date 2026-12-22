import { cn } from "~/lib/utils";
import {
  PIPELINE_LABEL_MAP,
  formatCompactTime,
  formatRunStatusLabel,
  formatScopeBadge,
} from "./constants";

function statusDotClass(status: string): string {
  switch (status) {
    case "completed":
      return "bg-emerald-500";
    case "partial_error":
      return "bg-amber-500";
    case "error":
      return "bg-rose-500";
    default:
      return "bg-slate-400";
  }
}

export function RecentRunsCard({
  runs,
  onOpenLogs,
}: {
  runs: SchedulerRunRecord[];
  onOpenLogs?: (runId: string) => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">最近运行记录</h2>
        <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
          {runs.length > 0 ? `最近 ${runs.length} 条` : "暂无记录"}
        </span>
      </div>

      <div
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
        style={{ borderColor: "var(--shell-border)" }}
      >
        {runs.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            尚无流水线运行记录。
          </div>
        ) : (
          runs.map((run) => {
            const draftCount = run.cascadedDraftSymbols?.length ?? 0;
            const upToDateCount = run.upToDateSymbols?.length ?? 0;
            const summaryParts: string[] = [];
            if (run.dueSymbols.length > 0) {
              summaryParts.push(`命中 ${run.dueSymbols.length}`);
            } else {
              summaryParts.push(`范围 ${run.totalStarred} · 无增量`);
            }
            if (upToDateCount > 0) {
              summaryParts.push(`智能跳过 ${run.upToDateSymbols?.join(", ")}`);
            }
            if (run.completedSymbols.length > 0) {
              summaryParts.push(`完成 ${run.completedSymbols.join(", ")}`);
            }
            if (draftCount > 0) {
              summaryParts.push(`新草稿 ${run.cascadedDraftSymbols?.join(", ")}`);
            }
            if (run.skippedSymbols.length > 0) {
              summaryParts.push(`顺延 ${run.skippedSymbols.length}`);
            }
            if (run.failedSymbols.length > 0) {
              summaryParts.push(
                `失败 ${run.failedSymbols
                  .map((f) => (f.pipeline ? `${f.symbol}(${f.pipeline})` : f.symbol))
                  .join(", ")}`,
              );
            }
            if (run.screenerRefreshed) {
              summaryParts.push("已刷新 Screener");
            }

            return (
              <div key={run.runId} className="px-5 py-3.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span
                      className={cn("size-2 rounded-full shrink-0", statusDotClass(run.status))}
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-100">
                      {formatRunStatusLabel(run.status)}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {formatCompactTime(run.startedAt)}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      {run.dryRun ? "Dry Run" : run.trigger === "schedule" ? "定时" : "手动"}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      {formatScopeBadge(run.scope)}
                    </span>
                    {Array.isArray(run.pipelines) && run.pipelines.length > 0 && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          {run.pipelines.map((p) => PIPELINE_LABEL_MAP[p] ?? p).join(" / ")}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{summaryParts.join(" · ")}</span>
                    {onOpenLogs && (
                      <button
                        type="button"
                        onClick={() => onOpenLogs(run.runId)}
                        className="font-sans text-xs text-cyan-700 hover:underline dark:text-cyan-300 shrink-0"
                      >
                        日志
                      </button>
                    )}
                  </div>
                </div>

                {run.error && (
                  <p className="pl-4 text-[11px] text-rose-600 dark:text-rose-400">{run.error}</p>
                )}
                {run.detectorErrors.length > 0 && (
                  <p className="pl-4 text-[11px] text-amber-600 dark:text-amber-300">
                    检测异常：
                    {run.detectorErrors
                      .map((e) => `${e.symbol} (${e.error ?? e.status})`)
                      .slice(0, 3)
                      .join(" · ")}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
