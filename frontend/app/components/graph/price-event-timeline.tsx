import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useChartTheme } from "~/hooks/useChartTheme";
import { cn } from "~/lib/utils";
import type {
  LogicChainView,
  NarrativeView,
  PriceBarPoint,
  ThesisContractView,
  TimelineEventMarker,
} from "./types";

const MAX_FORWARD_BAR_SNAP_DAYS = 4;

type ChartRangeKey = "3M" | "6M" | "1Y" | "ALL";

const CHART_RANGES: ReadonlyArray<{ key: ChartRangeKey; label: string; bars: number | null }> = [
  { key: "3M", label: "3M", bars: 65 },
  { key: "6M", label: "6M", bars: 130 },
  { key: "1Y", label: "1Y", bars: 252 },
  { key: "ALL", label: "全部", bars: null },
];

function applyVisibleRange(chart: IChartApi | null, barCount: number, rangeKey: ChartRangeKey) {
  if (!chart || barCount <= 0) return;
  const spec = CHART_RANGES.find((r) => r.key === rangeKey);
  const windowBars = spec?.bars ?? null;
  if (windowBars === null || barCount <= windowBars) {
    chart.timeScale().fitContent();
    return;
  }
  chart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, barCount - windowBars),
    to: barCount + 2,
  });
}

function calendarDayDiff(dateA: string, dateB: string): number {
  const msA = Date.parse(`${dateA}T00:00:00Z`);
  const msB = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return Number.POSITIVE_INFINITY;
  return Math.round(Math.abs(msB - msA) / 86_400_000);
}

function mapDateToClosestBar(date: string, bars: PriceBarPoint[]): string | null {
  if (bars.length === 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const firstDate = bars[0].date;
  const lastDate = bars[bars.length - 1].date;
  if (date < firstDate || date > lastDate) return null;
  for (const bar of bars) {
    if (bar.date >= date) {
      return calendarDayDiff(date, bar.date) <= MAX_FORWARD_BAR_SNAP_DAYS ? bar.date : null;
    }
  }
  return null;
}

function formatChartTime(time: Time | undefined): string | null {
  if (typeof time === "string") return time;
  if (typeof time === "number" && Number.isFinite(time)) {
    return new Date(time * 1000).toISOString().slice(0, 10);
  }
  if (time && typeof time === "object" && "year" in time && "month" in time && "day" in time) {
    const mm = String(time.month).padStart(2, "0");
    const dd = String(time.day).padStart(2, "0");
    return `${time.year}-${mm}-${dd}`;
  }
  return null;
}

function deduplicateSortedBars(bars: PriceBarPoint[]): PriceBarPoint[] {
  const byDate = new Map<string, PriceBarPoint>();
  for (const b of bars) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
      byDate.set(b.date, b);
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function markerColor(m: TimelineEventMarker): string {
  if (m.kind === "T") return "#f59e0b";
  if (m.impact === "negative") return "#f43f5e";
  if (m.impact === "positive") return "#10b981";
  return m.kind === "E" ? "#06b6d4" : "#64748b";
}

function formatReturnBadge(label: string, val: number | null) {
  if (val === null || !Number.isFinite(val)) return null;
  const cls =
    val > 0
      ? "text-emerald-700 dark:text-emerald-300"
      : val < 0
        ? "text-rose-700 dark:text-rose-300"
        : "text-slate-600 dark:text-slate-300";
  return (
    <span className={cn("font-mono tabular-nums text-[11px] font-medium", cls)}>
      {label} {val >= 0 ? "+" : ""}
      {val.toFixed(2)}%
    </span>
  );
}

export function PriceEventTimeline({
  symbol,
  priceBars,
  timelineMarkers,
  logicChain,
  narrative,
  thesis,
  canRefreshBars = false,
  refreshingBars = false,
  onRefreshBars,
}: {
  symbol: string;
  priceBars: PriceBarPoint[];
  timelineMarkers: TimelineEventMarker[];
  logicChain: LogicChainView | null;
  narrative: NarrativeView | null;
  thesis: ThesisContractView | null;
  canRefreshBars?: boolean;
  refreshingBars?: boolean;
  onRefreshBars?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const barCountRef = useRef(0);
  const { colors } = useChartTheme();
  const [rangeKey, setRangeKey] = useState<ChartRangeKey>("1Y");
  const rangeKeyRef = useRef<ChartRangeKey>(rangeKey);
  const handleRangeSelect = (nextKey: ChartRangeKey) => {
    rangeKeyRef.current = nextKey;
    setRangeKey(nextKey);
    applyVisibleRange(chartRef.current, barCountRef.current, nextKey);
  };
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(
    timelineMarkers[timelineMarkers.length - 1]?.id ?? null,
  );
  const [hoveredTooltip, setHoveredTooltip] = useState<{
    x: number;
    y: number;
    width: number;
    date: string;
    events: TimelineEventMarker[];
  } | null>(null);

  useEffect(() => {
    setSelectedMarkerId(timelineMarkers[timelineMarkers.length - 1]?.id ?? null);
    setHoveredTooltip(null);
  }, [symbol, timelineMarkers]);

  useEffect(() => {
    const container = containerRef.current;
    const uniqueBars = deduplicateSortedBars(priceBars);
    barCountRef.current = uniqueBars.length;
    if (!container || uniqueBars.length === 0) {
      chartRef.current = null;
      return;
    }

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: colors.background },
        textColor: colors.text,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      width: container.clientWidth,
      height: 280,
      crosshair: { mode: CrosshairMode.Normal },
      localization: { dateFormat: "yyyy-MM-dd" },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: "#10b981",
      downColor: "#f43f5e",
      borderVisible: false,
      wickUpColor: "#10b981",
      wickDownColor: "#f43f5e",
    });

    candleSeries.setData(
      uniqueBars.map((b) => ({
        time: b.date as Time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      })),
    );

    const markersByBarDate = new Map<string, TimelineEventMarker[]>();
    const markers: SeriesMarker<Time>[] = timelineMarkers
      .map((m): SeriesMarker<Time> | null => {
        const barDate = mapDateToClosestBar(m.date, uniqueBars);
        if (!barDate) return null;
        const bucket = markersByBarDate.get(barDate) ?? [];
        bucket.push(m);
        markersByBarDate.set(barDate, bucket);
        return {
          time: barDate as Time,
          position: m.kind === "T" ? "aboveBar" : "belowBar",
          color: markerColor(m),
          shape: m.kind === "T" ? "arrowDown" : "circle",
          text: m.kind,
        };
      })
      .filter((m): m is SeriesMarker<Time> => m !== null)
      .sort((a, b) => String(a.time).localeCompare(String(b.time)));

    if (markers.length > 0) {
      createSeriesMarkers(candleSeries, markers);
    }

    chartRef.current = chart;
    applyVisibleRange(chart, uniqueBars.length, rangeKeyRef.current);

    const handleCrosshairMove = (param: { time?: Time; point?: { x: number; y: number } }) => {
      if (
        !param.time ||
        !param.point ||
        param.point.x < 0 ||
        param.point.y < 0 ||
        param.point.x > container.clientWidth ||
        param.point.y > container.clientHeight
      ) {
        setHoveredTooltip(null);
        return;
      }
      const dateStr = formatChartTime(param.time);
      if (!dateStr) {
        setHoveredTooltip(null);
        return;
      }
      const events = markersByBarDate.get(dateStr);
      if (!events || events.length === 0) {
        setHoveredTooltip(null);
        return;
      }
      const tipW = Math.min(288, Math.max(180, container.clientWidth - 16));
      const tipH = Math.min(210, 88 * Math.min(events.length, 2) + (events.length > 2 ? 22 : 12));
      const preferRight = param.point.x + 12 + tipW <= container.clientWidth - 8;
      const rawX = preferRight ? param.point.x + 12 : param.point.x - tipW - 12;
      const x = Math.max(8, Math.min(Math.max(8, container.clientWidth - tipW - 8), rawX));
      const y = Math.max(
        8,
        Math.min(Math.max(8, container.clientHeight - tipH - 8), param.point.y - 64),
      );
      setHoveredTooltip({ x, y, width: tipW, date: dateStr, events });
    };

    const handleChartClick = (param: { time?: Time }) => {
      const dateStr = formatChartTime(param.time);
      if (!dateStr) return;
      const events = markersByBarDate.get(dateStr);
      if (events && events.length > 0) {
        setSelectedMarkerId((prev) => {
          const curIdx = events.findIndex((e) => e.id === prev);
          return events[(curIdx + 1) % events.length].id;
        });
      }
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);
    chart.subscribeClick(handleChartClick);

    const resizeObserver = new ResizeObserver(() => {
      if (container.clientWidth > 0) {
        chart.applyOptions({ width: container.clientWidth });
      }
    });
    resizeObserver.observe(container);

    return () => {
      chartRef.current = null;
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
      chart.unsubscribeClick(handleChartClick);
      resizeObserver.disconnect();
      chart.remove();
    };
  }, [colors, priceBars, timelineMarkers]);

  const selectedMarker =
    timelineMarkers.find((m) => m.id === selectedMarkerId) ??
    timelineMarkers[timelineMarkers.length - 1] ??
    null;

  return (
    <section
      id="section-timeline"
      className="scroll-mt-6 grid grid-cols-1 xl:grid-cols-3 gap-6 items-start"
    >
      {/* K-Line × Event Alignment */}
      <div
        className="xl:col-span-2 rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            股价 × 投研事件对齐轴{" "}
            <span className="font-mono tabular-nums font-normal text-slate-500 dark:text-slate-400">
              ({symbol})
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-cyan-500" />
              <span>[E] 财报 / 8-K</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-slate-500" />
              <span>[N] 叙事 / 新闻</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-amber-500" />
              <span>[T] Thesis 编译</span>
            </span>
            {priceBars.length > 0 && (
              <div
                className="inline-flex items-center rounded-lg border p-0.5 bg-slate-50/70 dark:bg-slate-900/60"
                style={{ borderColor: "var(--shell-border)" }}
                role="group"
                aria-label="K线时间范围"
              >
                {CHART_RANGES.map((r) => (
                  <button
                    key={r.key}
                    type="button"
                    aria-pressed={rangeKey === r.key}
                    onClick={() => handleRangeSelect(r.key)}
                    className={cn(
                      "rounded-md px-2 py-0.5 text-[11px] font-mono transition-colors cursor-pointer",
                      rangeKey === r.key
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs font-semibold"
                        : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200",
                    )}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            )}
            {canRefreshBars && onRefreshBars && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={refreshingBars}
                onClick={onRefreshBars}
                className="h-7 px-2.5 text-[11px] font-sans"
              >
                {refreshingBars ? "刷新中…" : "刷新日线"}
              </Button>
            )}
          </div>
        </div>

        <div className="px-6 py-4">
          {priceBars.length > 0 ? (
            <div className="relative">
              <div
                ref={containerRef}
                className="w-full h-[280px] rounded-xl border overflow-hidden"
                style={{ borderColor: "var(--shell-border)" }}
              />
              {hoveredTooltip && (
                <div
                  className="pointer-events-none absolute z-20 rounded-xl border p-2.5 text-xs backdrop-blur-md shadow-lg bg-white/95 dark:bg-slate-950/95 space-y-1.5"
                  style={{
                    left: `${hoveredTooltip.x}px`,
                    top: `${hoveredTooltip.y}px`,
                    width: `${hoveredTooltip.width}px`,
                    maxWidth: "calc(100% - 16px)",
                    borderColor: "var(--shell-border)",
                  }}
                >
                  {hoveredTooltip.events.slice(0, 2).map((ev) => (
                    <div key={ev.id} className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-mono tabular-nums text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          [{ev.kind}] {ev.date}
                        </span>
                        <div className="flex items-center gap-2">
                          {formatReturnBadge("当日", ev.dayReturnPct)}
                          {formatReturnBadge("次日", ev.nextDayReturnPct)}
                        </div>
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">
                        {ev.title}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                        {ev.detail}
                      </p>
                    </div>
                  ))}
                  {hoveredTooltip.events.length > 2 && (
                    <div
                      className="text-[11px] text-slate-400 pt-1 border-t"
                      style={{ borderColor: "var(--shell-border)" }}
                    >
                      还有 +{hoveredTooltip.events.length - 2} 条同日事件（点击 K 线切换）
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="h-44 flex flex-col items-center justify-center gap-3 text-xs text-slate-400">
              <span>
                暂无 {symbol} 本地日线行情缓存（可在 Screener 刷新行情快照或点击下方按钮拉取）。
              </span>
              {canRefreshBars && onRefreshBars && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={refreshingBars}
                  onClick={onRefreshBars}
                  className="h-7 px-3 text-xs"
                >
                  {refreshingBars ? "拉取中…" : `立即拉取 ${symbol} 日线`}
                </Button>
              )}
            </div>
          )}
        </div>

        {timelineMarkers.length > 0 && (
          <div className="px-6 py-4 bg-slate-50/50 dark:bg-slate-900/30 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {timelineMarkers.slice(-8).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMarkerId(m.id)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-[11px] font-mono tabular-nums transition-colors cursor-pointer",
                    selectedMarker?.id === m.id
                      ? "border-cyan-500 bg-cyan-50/70 text-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-200"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100/60 dark:hover:bg-slate-900/50",
                  )}
                  style={
                    selectedMarker?.id === m.id ? undefined : { borderColor: "var(--shell-border)" }
                  }
                >
                  [{m.kind}] {m.date.slice(5)} · {m.shortLabel}
                </button>
              ))}
            </div>

            {selectedMarker && (
              <div className="text-xs space-y-1 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">
                    <span className="font-mono tabular-nums">
                      [{selectedMarker.kind}] {selectedMarker.date}
                    </span>{" "}
                    · {selectedMarker.title}
                  </div>
                  <div className="flex items-center gap-3">
                    {formatReturnBadge("当日", selectedMarker.dayReturnPct)}
                    {formatReturnBadge("次日", selectedMarker.nextDayReturnPct)}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {selectedMarker.detail}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right Stack: Cross-Quarter Post-Mortem + Market Narrative Pulse */}
      <div className="space-y-6">
        <div
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="px-6 py-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              跨季验证记分卡 (Post-Mortem)
            </h2>
          </div>

          {logicChain && logicChain.postMortemHistory.length > 0 ? (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
              {logicChain.postMortemHistory.map((pm, idx) => (
                <div key={idx} className="px-5 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono tabular-nums text-[11px] text-slate-400">
                      {pm.quarter}
                    </span>
                    <Badge
                      variant={
                        pm.outcome === "hit"
                          ? "success"
                          : pm.outcome === "miss"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {pm.outcome === "hit" ? "已兑现" : pm.outcome === "miss" ? "证伪" : "待验"}
                    </Badge>
                  </div>
                  <div className="font-medium text-slate-800 dark:text-slate-100">
                    {pm.catalyst}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {pm.evidenceNote}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
              <div className="px-5 py-3 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                首次建档周期，尚无上季已发布基线可打分；以下关键催化将在下季财报自动核验：
              </div>
              {(() => {
                const catalysts =
                  thesis?.theses.flatMap((t) => t.nextCatalystsToWatch).slice(0, 3) ?? [];
                if (catalysts.length === 0) {
                  return (
                    <div className="px-5 py-3.5 text-[11px] text-slate-400">暂无待验催化事项。</div>
                  );
                }
                return catalysts.map((cat, idx) => (
                  <div key={idx} className="px-5 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {thesis?.fiscalPeriod ?? symbol} · 下一财季
                      </span>
                      <Badge variant="warning" className="text-[11px] px-1.5 py-0">
                        下季待验
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug">
                      {cat}
                    </p>
                  </div>
                ));
              })()}
            </div>
          )}
        </div>

        <div
          className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              市场叙事脉搏
            </h2>
            <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
              {narrative ? `${narrative.asOfDate} · 隔离于 Stage 0–1` : "隔离于 Stage 0–1"}
            </span>
          </div>

          {narrative ? (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
              {narrative.bullNarratives.slice(0, 2).map((b, idx) => (
                <div
                  key={`bull_${idx}`}
                  className="px-5 py-3 border-l-2 border-l-emerald-500/70 space-y-0.5"
                >
                  <div className="font-medium text-emerald-900 dark:text-emerald-200">
                    {b.headline}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {b.summary}
                  </p>
                </div>
              ))}
              {narrative.bearNarratives.slice(0, 2).map((b, idx) => (
                <div
                  key={`bear_${idx}`}
                  className="px-5 py-3 border-l-2 border-l-rose-500/70 space-y-0.5"
                >
                  <div className="font-medium text-rose-900 dark:text-rose-200">{b.headline}</div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {b.summary}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
              尚未采集市场叙事，可在定时流水线触发 narrative_pulse。
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
