import {
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
} from "lightweight-charts";
import type { ChartData, PriceData, SignalData } from "~/components/kline-chart";
import { calculateCPRatioSeries } from "~/utils/chart-helpers";
import type { KlineLegendState, MaVisibilityState, OptionSignal } from "./types";
import {
  aggregateLineSeriesByPeriod,
  clamp,
  mapDateToPeriodKey,
  toOptionHoverSummary,
  toOptionLabel,
  type DailyOptionFlow,
  type KlineTimeframe,
  type OptionHoverSummary,
} from "~/utils/kline-chart-aggregation";
import { formatUnsignedMoneyShort } from "~/utils/money-format";
import { calcReturnPercent } from "~/utils/return-math";
import type { VolatilityZone } from "~/utils/volatility";

const CANDLE_COLORS = { up: "#26a69a", down: "#ef5350" } as const;

const MA_CONFIG: ReadonlyArray<{
  key: keyof MaVisibilityState;
  color: string;
  label: string;
}> = [
  { key: "ma20", color: "#FACC15", label: "MA20" },
  { key: "ma60", color: "#A855F7", label: "MA60" },
  { key: "ma120", color: "#22D3EE", label: "MA120" },
];

const RANGE_TO_MONTHS: Record<string, number> = {
  "6m": 6,
  "1y": 12,
  "3y": 36,
  "5y": 60,
  all: 0,
};

export interface CandlePoint {
  time: Time;
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Add the main candlestick series and visible moving-average overlays.
 */
export function addMainPriceAndMaSeries(
  chart: IChartApi,
  aggregatedPrices: PriceData[],
  mas: ChartData["mas"],
  maVisible: MaVisibilityState,
  timeframe: KlineTimeframe,
): {
  candlestickSeries: ISeriesApi<"Candlestick">;
  chartDataPoints: CandlePoint[];
} {
  const candlestickSeries = chart.addSeries(CandlestickSeries, {
    upColor: CANDLE_COLORS.up,
    downColor: CANDLE_COLORS.down,
    borderVisible: false,
    wickUpColor: CANDLE_COLORS.up,
    wickDownColor: CANDLE_COLORS.down,
  });

  const chartDataPoints: CandlePoint[] = aggregatedPrices.map((p) => ({
    time: p.date as Time,
    open: p.open,
    high: p.high,
    low: p.low,
    close: p.close,
  }));
  candlestickSeries.setData(chartDataPoints);

  if (mas) {
    MA_CONFIG.forEach(({ key, color }) => {
      if (maVisible[key] && mas[key]) {
        const series = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          crosshairMarkerVisible: false,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        const maSeriesData = aggregateLineSeriesByPeriod(
          mas[key].map((d) => ({ date: d.date, val: d.val })),
          timeframe,
        );
        series.setData(maSeriesData.map((d) => ({ time: d.date as Time, value: d.val })));
      }
    });
  }

  return { candlestickSeries, chartDataPoints };
}

/**
 * Add the 5-day moving average Call/Put premium ratio line on the left Y-axis.
 */
export function addCpRatioOverlay(
  chart: IChartApi,
  optionSignals: OptionSignal[],
  timeframe: KlineTimeframe,
  borderColor: string,
): void {
  const cpRatioData = calculateCPRatioSeries(optionSignals);
  const cpRatioAggregated = aggregateLineSeriesByPeriod(
    cpRatioData.map((d) => ({ date: d.time as string, val: d.value })),
    timeframe,
  );

  const cpRatioSeries = chart.addSeries(LineSeries, {
    color: "#F472B6",
    lineWidth: 2,
    crosshairMarkerVisible: true,
    priceLineVisible: false,
    lastValueVisible: false,
    priceScaleId: "left",
  });
  cpRatioSeries.setData(cpRatioAggregated.map((d) => ({ time: d.date as Time, value: d.val })));

  chart.priceScale("left").applyOptions({
    visible: true,
    borderColor,
  });
}

/**
 * Add the net option flow histogram on an isolated lower-margin scale.
 */
export function addOptionFlowHistogram(
  chart: IChartApi,
  aggregatedOptionFlows: DailyOptionFlow[],
): void {
  if (aggregatedOptionFlows.length === 0) return;

  const optionFlowSeries = chart.addSeries(HistogramSeries, {
    priceScaleId: "optionFlow",
    priceFormat: { type: "price", precision: 1, minMove: 0.1 },
    priceLineVisible: false,
    lastValueVisible: false,
    base: 0,
  });

  chart.priceScale("optionFlow").applyOptions({
    scaleMargins: { top: 0.76, bottom: 0.02 },
    autoScale: true,
  });

  optionFlowSeries.setData(
    aggregatedOptionFlows.map((flow) => {
      const intensity = clamp(Math.abs(flow.strength) / 3, 0, 1);
      const alpha = 0.3 + intensity * 0.5;
      const color =
        flow.netPremium >= 0
          ? `rgba(34, 197, 94, ${alpha.toFixed(3)})`
          : `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
      return {
        time: flow.date as Time,
        value: flow.netPremium / 1_000_000,
        color,
      };
    }),
  );
}

/**
 * Build sorted candlestick markers for RSI, drawdown, and extreme/risk option flows.
 */
export function buildKlineMarkers(
  signals: SignalData,
  aggregatedOptionFlows: DailyOptionFlow[],
  totalFlowThreshold: number,
  absNetFlowThreshold: number,
  timeframe: KlineTimeframe,
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];

  signals.rsi.forEach((s) => {
    const isHighConviction = s.val < 25;
    const markerTime = mapDateToPeriodKey(s.date, timeframe);
    markers.push({
      time: markerTime as Time,
      position: "belowBar",
      color: "#2196F3",
      shape: "arrowUp",
      text: isHighConviction ? `🔥 RSI ${s.val.toFixed(2)}` : `RSI ${s.val.toFixed(2)}`,
      size: isHighConviction ? 2 : 1,
    });
  });

  signals.dd.forEach((s) => {
    const markerTime = mapDateToPeriodKey(s.date, timeframe);
    markers.push({
      time: markerTime as Time,
      position: "belowBar",
      color: "#FF9800",
      shape: "arrowUp",
      text: `DD ${(s.val * 100).toFixed(2)}% ${s.rank ? `(R${s.rank.toFixed(0)})` : ""}`,
    });
  });

  if (aggregatedOptionFlows.length > 0) {
    aggregatedOptionFlows
      .filter((flow) => {
        const isExtremeFlow =
          flow.totalPremium >= totalFlowThreshold ||
          Math.abs(flow.netPremium) >= absNetFlowThreshold;
        const isRiskFlow = flow.nearExpiryRatio >= 0.3;
        return isExtremeFlow || isRiskFlow;
      })
      .forEach((flow) => {
        const label = toOptionLabel(flow);
        let text = `${label}${formatUnsignedMoneyShort(flow.netPremium)}`;
        if (label === "RISK") {
          const riskSide = flow.netPremium >= 0 ? "C" : "P";
          const riskAmount = flow.netPremium >= 0 ? flow.callPremium : flow.putPremium;
          text = `RISK ${riskSide}${formatUnsignedMoneyShort(riskAmount)}`;
        }
        markers.push({
          time: flow.date as Time,
          position: "aboveBar",
          color:
            label === "RISK"
              ? "#F59E0B"
              : label === "B+"
                ? "#22C55E"
                : label === "S+"
                  ? "#EF4444"
                  : "#94A3B8",
          shape: "arrowDown",
          text,
          size: Math.abs(flow.strength) >= 2 ? 2 : 1,
        });
      });
  }

  markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return markers;
}

/**
 * Apply initial or resized visible time range according to timeframe and range selector.
 */
export function applyKlineVisibleRange(
  chart: IChartApi,
  chartDataPoints: CandlePoint[],
  timeframe: KlineTimeframe,
  range: string,
): void {
  if (chartDataPoints.length === 0) return;
  const lastDate = chartDataPoints[chartDataPoints.length - 1]?.time;
  if (!lastDate) return;

  if (timeframe === "1W") {
    const startIdx = Math.max(0, chartDataPoints.length - 60);
    chart.timeScale().setVisibleLogicalRange({ from: startIdx, to: chartDataPoints.length - 1 });
    return;
  }

  if (timeframe === "1M") {
    const startIdx = Math.max(0, chartDataPoints.length - 36);
    chart.timeScale().setVisibleLogicalRange({ from: startIdx, to: chartDataPoints.length - 1 });
    return;
  }

  const months = RANGE_TO_MONTHS[range] || 6;
  if (months > 0) {
    const startIdx = chartDataPoints.findIndex((p) => {
      const pDate = new Date(p.time.toString());
      const endDate = new Date(lastDate.toString());
      const monthsDiff =
        (endDate.getFullYear() - pDate.getFullYear()) * 12 +
        (endDate.getMonth() - pDate.getMonth());
      return monthsDiff <= months;
    });
    if (startIdx > 0) {
      chart.timeScale().setVisibleRange({ from: chartDataPoints[startIdx].time, to: lastDate });
    } else {
      chart.timeScale().fitContent();
    }
  } else {
    chart.timeScale().fitContent();
  }
}

function readCandlestickPoint(
  param: MouseEventParams,
  candlestickSeries: ISeriesApi<"Candlestick">,
  fallback?: CandlePoint,
): { open: number; close: number } | undefined {
  const seriesEntry = param.seriesData.get(candlestickSeries);
  if (
    seriesEntry &&
    typeof seriesEntry === "object" &&
    "open" in seriesEntry &&
    "close" in seriesEntry &&
    typeof seriesEntry.open === "number" &&
    typeof seriesEntry.close === "number"
  ) {
    return { open: seriesEntry.open, close: seriesEntry.close };
  }
  return fallback;
}

/**
 * Compute legend and option hover state for a crosshair event or the latest bar fallback.
 */
export function resolveLegendAndOptionHover(
  param: MouseEventParams,
  context: {
    candlestickSeries: ISeriesApi<"Candlestick">;
    chartDataPoints: CandlePoint[];
    volatilityVisible: boolean;
    rsiVisible: boolean;
    volatilityByDate: Map<string, number>;
    rsiByDate: Map<string, number>;
    volatilityZoneByDate: Map<string, VolatilityZone>;
    optionFlowByDate: Map<string, DailyOptionFlow>;
  },
): { legend: KlineLegendState; optionHover: OptionHoverSummary | null } | null {
  const {
    candlestickSeries,
    chartDataPoints,
    volatilityVisible,
    rsiVisible,
    volatilityByDate,
    rsiByDate,
    volatilityZoneByDate,
    optionFlowByDate,
  } = context;

  const buildResult = (
    dateStr: string,
    open: number,
    close: number,
    prevClose: number | undefined,
  ) => {
    const changePercent = prevClose !== undefined ? (calcReturnPercent(close, prevClose) ?? 0) : 0;
    const flow = optionFlowByDate.get(dateStr);
    return {
      legend: {
        open,
        close,
        date: dateStr,
        changePercent,
        volatility: volatilityVisible ? volatilityByDate.get(dateStr) : undefined,
        rsi: rsiVisible ? rsiByDate.get(dateStr) : undefined,
        volatilityZone: volatilityVisible ? volatilityZoneByDate.get(dateStr) : undefined,
      },
      optionHover: flow ? toOptionHoverSummary(flow) : null,
    };
  };

  if (param.time && param.point) {
    const timeStr = param.time.toString();
    const currentIndex = chartDataPoints.findIndex((p) => p.time.toString() === timeStr);
    const candle = readCandlestickPoint(param, candlestickSeries, chartDataPoints[currentIndex]);
    if (candle) {
      const prevClose = currentIndex > 0 ? chartDataPoints[currentIndex - 1].close : undefined;
      return buildResult(timeStr, candle.open, candle.close, prevClose);
    }
  }

  const last = chartDataPoints[chartDataPoints.length - 1];
  if (!last) return null;

  const prevClose =
    chartDataPoints.length > 1 ? chartDataPoints[chartDataPoints.length - 2].close : undefined;
  return buildResult(last.time.toString(), last.open, last.close, prevClose);
}
