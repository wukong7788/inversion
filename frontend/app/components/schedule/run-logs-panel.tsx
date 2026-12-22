import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Select } from "~/components/ui/select";
import { cn } from "~/lib/utils";
import {
  PIPELINE_LABEL_MAP,
  formatCompactTime,
  formatRunStatusLabel,
  formatScopeBadge,
} from "./constants";

type LogFilterMode = "all" | "skip" | "issues";

function formatEntryClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function levelBadgeProps(level: SchedulerLogLevel): { label: string; className: string } {
  switch (level) {
    case "skip":
      return {
        label: "跳过",
        className:
          "bg-amber-500/15 text-amber-800 border-amber-500/30 dark:text-amber-200 dark:border-amber-500/40",
      };
    case "tool":
      return {
        label: "工具",
        className:
          "bg-slate-500/10 text-slate-600 border-slate-300/60 dark:text-slate-300 dark:border-slate-700",
      };
    case "success":
      return {
        label: "完成",
        className:
          "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-300 dark:border-emerald-500/40",
      };
    case "warn":
      return {
        label: "告警",
        className:
          "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-300 dark:border-amber-500/40",
      };
    case "error":
      return {
        label: "失败",
        className:
          "bg-rose-500/15 text-rose-700 border-rose-500/30 dark:text-rose-300 dark:border-rose-500/40",
      };
    default:
      return {
        label: "信息",
        className:
          "bg-cyan-500/10 text-cyan-700 border-cyan-500/25 dark:text-cyan-300 dark:border-cyan-500/30",
      };
  }
}

export function RunLogsPanel({
  runs,
  activeRun,
  selectedRunId,
  entries,
  loading,
  bridgeAvailable,
  onSelectRun,
  onRefresh,
  onStop,
}: {
  runs: SchedulerRunRecord[];
  activeRun: SchedulerActiveRun | null;
  selectedRunId: string | null;
  entries: SchedulerLogEntry[];
  loading: boolean;
  bridgeAvailable: boolean;
  onSelectRun: (runId: string) => void;
  onRefresh: () => void;
  onStop: () => void;
}) {
  const [filterMode, setFilterMode] = useState<LogFilterMode>("all");
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const runOptions = useMemo(() => {
    const list: Array<{
      runId: string;
      label: string;
      isLive: boolean;
      smartSkip: boolean;
      upToDateCount: number;
      completedCount: number;
      failedCount: number;
    }> = [];

    if (activeRun) {
      list.push({
        runId: activeRun.runId,
        label: `运行中 · ${formatCompactTime(activeRun.startedAt)} · ${formatScopeBadge(activeRun.scope)}`,
        isLive: true,
        smartSkip: activeRun.smartSkip !== false,
        upToDateCount: 0,
        completedCount: activeRun.processedCount,
        failedCount: 0,
      });
    }

    for (const r of runs) {
      if (activeRun && r.runId === activeRun.runId) continue;
      list.push({
        runId: r.runId,
        label: `${formatCompactTime(r.startedAt)} · ${formatRunStatusLabel(r.status)} · ${formatScopeBadge(r.scope)}${r.dryRun ? " · Dry Run" : ""}`,
        isLive: false,
        smartSkip: r.smartSkip !== false,
        upToDateCount: r.upToDateSymbols?.length ?? 0,
        completedCount: r.completedSymbols.length,
        failedCount: r.failedSymbols.length,
      });
    }

    return list;
  }, [activeRun, runs]);

  const effectiveRunId = selectedRunId ?? runOptions[0]?.runId ?? "";

  const filteredEntries = useMemo(() => {
    if (filterMode === "skip") {
      return entries.filter((e) => e.level === "skip");
    }
    if (filterMode === "issues") {
      return entries.filter((e) => e.level === "warn" || e.level === "error");
    }
    return entries;
  }, [entries, filterMode]);

  const skipCount = useMemo(() => entries.filter((e) => e.level === "skip").length, [entries]);
  const issueCount = useMemo(
    () => entries.filter((e) => e.level === "warn" || e.level === "error").length,
    [entries],
  );

  useEffect(() => {
    if (!activeRun || !viewportRef.current) return;
    if (effectiveRunId !== activeRun.runId) return;
    viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
  }, [activeRun, effectiveRunId, filteredEntries.length]);

  const activeSelectionMeta = runOptions.find((r) => r.runId === effectiveRunId) ?? null;

  return (
    <section className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">运行日志</h2>
          <Select
            aria-label="选择运行批次"
            value={effectiveRunId}
            disabled={!bridgeAvailable || runOptions.length === 0}
            onChange={(e) => {
              if (e.target.value) onSelectRun(e.target.value);
            }}
            className="h-8 w-72 max-w-full text-xs"
          >
            {runOptions.length === 0 ? (
              <option value="">暂无运行批次</option>
            ) : (
              runOptions.map((opt) => (
                <option key={opt.runId} value={opt.runId}>
                  {opt.label}
                </option>
              ))
            )}
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 p-0.5 text-xs">
            {(
              [
                { key: "all", label: `全部 (${entries.length})` },
                { key: "skip", label: `智能跳过 (${skipCount})` },
                { key: "issues", label: `错误与告警 (${issueCount})` },
              ] as Array<{ key: LogFilterMode; label: string }>
            ).map((tab) => {
              const active = filterMode === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilterMode(tab.key)}
                  className={cn(
                    "rounded-md px-2.5 py-1 transition-colors",
                    active
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100 font-medium"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!bridgeAvailable || loading}
            onClick={onRefresh}
          >
            {loading ? "加载中..." : "刷新日志"}
          </Button>

          {activeRun && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onStop}
              className="border-rose-500/50 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
            >
              停止运行
            </Button>
          )}
        </div>
      </div>

      {/* Main Flat Surface */}
      <div
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md overflow-hidden"
        style={{ borderColor: "var(--shell-border)" }}
      >
        {/* Summary Strip */}
        {(activeSelectionMeta || activeRun) && (
          <div
            className="px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400"
            style={{ borderColor: "var(--shell-border)" }}
          >
            <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
              {activeSelectionMeta && <span>批次 {activeSelectionMeta.runId}</span>}
              {activeSelectionMeta && (
                <>
                  <span>·</span>
                  <span>{activeSelectionMeta.smartSkip ? "智能跳过已开启" : "已关闭智能跳过"}</span>
                </>
              )}
              {activeRun && activeRun.runId === effectiveRunId && (
                <>
                  <span>·</span>
                  <span className="text-amber-700 dark:text-amber-300">
                    {activeRun.phase}
                    {activeRun.currentSymbol ? ` (${activeRun.currentSymbol})` : ""} ·{" "}
                    {activeRun.processedCount}/{activeRun.totalDue}
                  </span>
                </>
              )}
            </div>
            {skipCount > 0 && (
              <span className="text-amber-700 dark:text-amber-300">
                已智能跳过 {skipCount} 项已有最新数据标的
              </span>
            )}
          </div>
        )}

        {/* Log Lines */}
        <div
          ref={viewportRef}
          className="max-h-[540px] overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800/60"
        >
          {!bridgeAvailable ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              仅桌面端可读取实时与历史运行日志。
            </div>
          ) : loading && entries.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              正在读取日志...
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {entries.length === 0
                ? "当前尚无日志记录，可点击各流水线上的「运行」或在此前批次启动任务。"
                : "当前筛选条件下没有匹配的日志。"}
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const badge = levelBadgeProps(entry.level);
              const pipeLabel = entry.pipeline
                ? (PIPELINE_LABEL_MAP[entry.pipeline] ?? entry.pipeline)
                : null;
              return (
                <div
                  key={entry.id}
                  className="px-5 py-2.5 flex items-start gap-3 text-xs leading-relaxed hover:bg-slate-50/70 dark:hover:bg-slate-800/35"
                >
                  <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0 pt-0.5">
                    {formatEntryClock(entry.timestamp)}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center justify-center rounded border px-1.5 py-0.2 text-[10px] font-medium shrink-0 mt-0.5",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-slate-800 dark:text-slate-100 break-words">
                      {(pipeLabel || entry.symbol) && (
                        <span className="mr-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          [{[pipeLabel, entry.symbol].filter(Boolean).join(" · ")}]
                        </span>
                      )}
                      <span>{entry.message}</span>
                    </div>
                    {entry.detail && (
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                        {entry.detail}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
