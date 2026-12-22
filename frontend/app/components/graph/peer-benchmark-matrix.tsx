import { useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ScheduleIcon } from "~/components/ui/icons";
import { cn } from "~/lib/utils";
import type { PeerBenchmarkGroupView, PeerRelativePosition } from "./types";

function positionMeta(pos: PeerRelativePosition): {
  label: string;
  dotClass: string;
  badgeCls: string;
} {
  switch (pos) {
    case "leading":
      return {
        label: "行业领先",
        dotClass: "bg-emerald-500",
        badgeCls: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-300",
      };
    case "in_line":
      return {
        label: "行业同步",
        dotClass: "bg-cyan-500",
        badgeCls: "bg-cyan-500/10 text-cyan-700 border-cyan-500/30 dark:text-cyan-300",
      };
    case "lagging":
      return {
        label: "相对承压",
        dotClass: "bg-rose-500",
        badgeCls: "bg-rose-500/10 text-rose-700 border-rose-500/30 dark:text-rose-300",
      };
    default:
      return {
        label: "结构分化",
        dotClass: "bg-amber-500",
        badgeCls: "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-300",
      };
  }
}

export function PeerBenchmarkMatrix({
  symbol,
  groups,
  onOpenCompareTab,
  onOpenScheduler,
}: {
  symbol: string;
  groups: PeerBenchmarkGroupView[];
  onOpenCompareTab: () => void;
  onOpenScheduler: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [symbol, groups.length]);

  const safeIndex = activeIndex >= 0 && activeIndex < groups.length ? activeIndex : 0;
  const activeGroup = groups[safeIndex] ?? null;

  if (!activeGroup) {
    return (
      <section
        id="section-peers"
        className="scroll-mt-6 rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm px-6 py-4 flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <div className="space-y-0.5 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            行业分部同业对标 (Peer Benchmark Matrix)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            当前 <span className="font-mono font-semibold">{symbol}</span>{" "}
            尚未合入分部同业对标矩阵，可在定时流水线启用{" "}
            <code className="font-mono">analyst_benchmark</code> 补充横向锚定。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenCompareTab}
            className="h-7 px-2.5 text-xs"
          >
            主题横评
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenScheduler}
            className="h-7 px-2.5 text-xs gap-1.5"
          >
            <ScheduleIcon size={13} />
            <span>定时流水线</span>
          </Button>
        </div>
      </section>
    );
  }

  const pos = positionMeta(activeGroup.relativePosition);

  return (
    <section
      id="section-peers"
      className="scroll-mt-6 rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
      style={{ borderColor: "var(--shell-border)" }}
    >
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              行业分部同业对标 (Peer Benchmark Matrix)
            </h2>
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                pos.badgeCls,
              )}
            >
              <span className={cn("inline-block size-1.5 rounded-full", pos.dotClass)} />
              <span>{pos.label}</span>
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            按同一财季/TTM 口径横向对照同业硬指标，区分公司自身执行问题与行业共性周期。
          </p>
        </div>

        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border bg-slate-100/60 dark:bg-slate-900/60"
          style={{ borderColor: "var(--shell-border)" }}
        >
          {groups.map((grp, idx) => (
            <button
              key={`${grp.id}_${idx}`}
              type="button"
              aria-pressed={idx === safeIndex}
              onClick={() => setActiveIndex(idx)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                idx === safeIndex
                  ? "bg-cyan-50 text-cyan-700 ring-1 ring-cyan-200/80 dark:bg-cyan-500/20 dark:text-cyan-300 dark:ring-cyan-500/40"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100",
              )}
            >
              {grp.segmentName}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto px-6">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr
              className="border-b text-slate-500 dark:text-slate-400"
              style={{ borderColor: "var(--shell-border)" }}
            >
              <th className="py-3 pr-3 text-left font-medium min-w-28">标的</th>
              <th className="px-2 py-3 text-left font-medium min-w-20">财季</th>
              {activeGroup.metricColumns.map((col, colIdx) => (
                <th key={`${col}_${colIdx}`} className="px-2 py-3 text-right font-medium min-w-24">
                  {col}
                </th>
              ))}
              <th className="pl-3 py-3 text-left font-medium min-w-44">关键备注</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {activeGroup.rows.map((row, rowIdx) => (
              <tr
                key={`${activeGroup.id}_${row.symbol}_${row.fiscalPeriod}_${rowIdx}`}
                className={cn(row.isSubject && "bg-cyan-50/50 dark:bg-cyan-950/20")}
              >
                <td className="py-3 pr-3">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        "font-mono tabular-nums font-bold",
                        row.isSubject
                          ? "text-cyan-700 dark:text-cyan-300"
                          : "text-slate-800 dark:text-slate-100",
                      )}
                    >
                      {row.symbol}
                    </span>
                    {row.isSubject && (
                      <Badge variant="default" className="px-1.5 py-0 text-[11px]">
                        本标的
                      </Badge>
                    )}
                  </div>
                  {row.companyName && row.companyName !== row.symbol && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {row.companyName}
                    </div>
                  )}
                </td>
                <td className="px-2 py-3 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                  <div>{row.fiscalPeriod || "-"}</div>
                  {row.asOfDate && (
                    <div className="text-[11px] text-slate-400 dark:text-slate-500">
                      {row.asOfDate}
                    </div>
                  )}
                </td>
                {activeGroup.metricColumns.map((col, colIdx) => (
                  <td
                    key={`${col}_${colIdx}`}
                    className={cn(
                      "px-2 py-3 text-right font-mono tabular-nums",
                      row.isSubject
                        ? "font-semibold text-slate-900 dark:text-slate-50"
                        : "text-slate-700 dark:text-slate-200",
                    )}
                  >
                    {row.metrics[col] ?? "-"}
                  </td>
                ))}
                <td className="pl-3 py-3 text-[11px] text-slate-600 dark:text-slate-300">
                  {row.highlightNote ?? "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="px-6 py-3.5 bg-slate-50/50 dark:bg-slate-900/30 text-xs text-slate-600 dark:text-slate-300 space-y-1">
        <div>
          <span className="font-semibold text-slate-800 dark:text-slate-100">行业取舍结论：</span>
          {activeGroup.takeaway}
        </div>
        {activeGroup.sourceNote && (
          <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
            {activeGroup.sourceNote}
          </div>
        )}
      </div>
    </section>
  );
}
