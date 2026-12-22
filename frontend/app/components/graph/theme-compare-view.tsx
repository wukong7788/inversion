import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import type { ThemeCompareGroup } from "./types";

export function ThemeCompareView({
  groups,
  onSelectSymbol,
}: {
  groups: ThemeCompareGroup[];
  onSelectSymbol: (symbol: string) => void;
}) {
  if (groups.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1440px] px-8 py-12 text-center text-xs text-slate-500">
          暂无跨标的投资主线（`thesis/*.json`）可供横向对比。
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[1440px] px-8 py-7 space-y-6">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            跨标的主题能级与拆弹对决 (<code className="font-mono">thesis_key</code>)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            按标准化产业主题聚合同业公司，直接比较营收占比、增量贡献率与拆弹通关率；点击任意行切回单标的图谱。
          </p>
        </div>

        <div className="space-y-6">
          {groups.map((group) => (
            <section
              key={group.thesisKey}
              className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
              style={{ borderColor: "var(--shell-border)" }}
            >
              <div className="px-6 py-4 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100">
                  #{group.thesisKey}
                </h3>
                <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                  {group.entries.length} 标的
                </span>
              </div>

              <div className="overflow-x-auto px-6">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr
                      className="border-b text-slate-500 dark:text-slate-400"
                      style={{ borderColor: "var(--shell-border)" }}
                    >
                      <th className="py-3 pr-3 text-left font-medium">标的</th>
                      <th className="px-2 py-3 text-left font-medium">周期 / 状态</th>
                      <th className="px-2 py-3 text-center font-medium">能级</th>
                      <th className="px-2 py-3 text-right font-medium">营收占比</th>
                      <th className="px-2 py-3 text-right font-medium">预期增速</th>
                      <th className="px-2 py-3 text-right font-medium">增量贡献</th>
                      <th className="px-2 py-3 text-center font-medium">拆弹进度</th>
                      <th className="pl-3 py-3 text-left font-medium">主线核心假定</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {group.entries.map((e) => {
                      const trendArrow =
                        e.trend === "accelerating" ? "↑" : e.trend === "decelerating" ? "↓" : "→";
                      return (
                        <tr
                          key={`${group.thesisKey}_${e.symbol}_${e.thesisName}`}
                          onClick={() => onSelectSymbol(e.symbol)}
                          className="cursor-pointer hover:bg-cyan-50/40 dark:hover:bg-cyan-950/20 transition-colors"
                        >
                          <td className="py-3 pr-3">
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                onSelectSymbol(e.symbol);
                              }}
                              className="text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/50 cursor-pointer group"
                            >
                              <div className="font-mono tabular-nums font-bold text-cyan-700 dark:text-cyan-300 group-hover:underline">
                                {e.symbol}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {e.companyName}
                              </div>
                            </button>
                          </td>
                          <td className="px-2 py-3 font-mono tabular-nums text-[11px]">
                            <span>{e.fiscalPeriod}</span>
                            {e.status === "draft" && (
                              <Badge variant="warning" className="ml-1.5 text-[11px] px-1.5 py-0">
                                草稿
                              </Badge>
                            )}
                          </td>
                          <td className="px-2 py-3 text-center">
                            <Badge
                              variant={
                                e.tier === "S"
                                  ? "default"
                                  : e.tier === "A"
                                    ? "success"
                                    : "secondary"
                              }
                              className="font-mono tabular-nums"
                            >
                              {e.tier} 级 {trendArrow}
                            </Badge>
                          </td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums">
                            {e.revenueSharePct.toFixed(1)}%
                          </td>
                          <td className="px-2 py-3 text-right font-mono tabular-nums">
                            {e.expectedGrowthPct >= 0 ? "+" : ""}
                            {e.expectedGrowthPct.toFixed(1)}%
                          </td>
                          <td
                            className={cn(
                              "px-2 py-3 text-right font-mono tabular-nums font-semibold",
                              e.growthContributionPct >= 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400",
                            )}
                          >
                            {e.growthContributionPct >= 0 ? "+" : ""}
                            {e.growthContributionPct.toFixed(1)}%
                          </td>
                          <td className="px-2 py-3 text-center font-mono tabular-nums">
                            {e.hurdleClearedCount}/{e.hurdleTotalCount}
                          </td>
                          <td className="pl-3 py-3 text-slate-600 dark:text-slate-300 max-w-md">
                            <div className="font-medium text-slate-800 dark:text-slate-100">
                              {e.thesisName}
                            </div>
                            <div className="text-[11px] line-clamp-1">{e.coreHypothesis}</div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
