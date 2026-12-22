import { useEffect, useRef, useState } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  createSeriesMarkers,
  type MouseEventParams,
} from "lightweight-charts";
import type { ChartData } from "../components/kline-chart";
import type { OptionSignal } from "./kline-chart/types";
import {
  aggregateLineSeriesByPeriod,
  aggregateOptionFlows,
  aggregatePriceData,
  percentile,
  type KlineTimeframe,
  type OptionHoverSummary,
} from "~/utils/kline-chart-aggregation";
import {
  calculateRollingVolatilityBands,
  classifyVolatility,
  type VolatilityBands,
} from "~/utils/volatility";
import {
  addCpRatioOverlay,
  addMainPriceAndMaSeries,
  addOptionFlowHistogram,
  applyKlineVisibleRange,
  buildKlineMarkers,
  resolveLegendAndOptionHover,
} from "./kline-chart/overlays-and-markers";
import {
  INDICATOR_BAND_WINDOW,
  MAIN_PANE_HEIGHT,
  SUBCHART_HEIGHT,
  buildSubchartPanes,
} from "./kline-chart/subcharts";
import type {
  KlineLegendState,
  MaVisibilityState,
  SubchartLabel,
  VolatilityPoint,
} from "./kline-chart/types";
import { useChartTheme } from "./useChartTheme";

export type { OptionHoverSummary };

/**
 * Manage Lightweight Charts lifecycle, multi-pane subcharts, option overlays, and legend state.
 */
export function useKlineChart(
  data: ChartData | null,
  range: string,
  optionSignals: OptionSignal[] | undefined,
  divYieldSeries?: { time: string; value: number }[],
  market: "us" | "cn" = "us",
) {
  const { colors, isDark } = useChartTheme();
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const [maVisible, setMaVisible] = useState<MaVisibilityState>({
    ma20: true,
    ma60: true,
    ma120: true,
  });
  const [cpRatioVisible, setCpRatioVisible] = useState(false);
  const [rsiVisible, setRsiVisible] = useState(true);
  const [volatilityVisible, setVolatilityVisible] = useState(true);
  const [timeframe, setTimeframe] = useState<KlineTimeframe>("1D");
  const [subchartLabels, setSubchartLabels] = useState<SubchartLabel[]>([]);
  const [legend, setLegend] = useState<KlineLegendState | null>(null);
  const [optionHover, setOptionHover] = useState<OptionHoverSummary | null>(null);

  useEffect(() => {
    if (!data || !chartContainerRef.current) {
      setOptionHover(null);
      setSubchartLabels([]);
      return;
    }

    const container = chartContainerRef.current;
    const barSpacing = 6;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: colors.background },
        textColor: colors.text,
      },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      width: container.clientWidth,
      height: container.clientHeight,
      trackingMode: { exitMode: 0 },
      // Keep the chart viewport fixed for touch gestures and Mac trackpad
      // scrolling so page scrolling cannot turn into chart zooming.
      handleScale: { mouseWheel: false, pinch: false },
      handleScroll: {
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: false,
        vertTouchDrag: false,
      },
      localization: { dateFormat: "yyyy-MM-dd" },
      timeScale: {
        borderColor: colors.border,
        visible: true,
        barSpacing,
        minBarSpacing: barSpacing * 0.5,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          width: 1,
          color: isDark ? "#94a3b833" : "#64748b33",
          style: 0,
          labelBackgroundColor: isDark ? "#334155" : "#e2e8f0",
          labelVisible: true,
        },
        horzLine: {
          color: isDark ? "#334155" : "#e2e8f0",
          labelBackgroundColor: isDark ? "#334155" : "#e2e8f0",
          labelVisible: true,
        },
      },
    });

    const aggregatedPrices = aggregatePriceData(data.prices, timeframe);
    const { candlestickSeries, chartDataPoints } = addMainPriceAndMaSeries(
      chart,
      aggregatedPrices,
      data.mas,
      maVisible,
      timeframe,
    );

    const aggregatedOptionFlows =
      optionSignals && optionSignals.length > 0
        ? aggregateOptionFlows(optionSignals, timeframe)
        : [];
    const optionFlowByDate = new Map(
      aggregatedOptionFlows.map((flow) => [flow.date, flow] as const),
    );
    const totalFlowThreshold =
      aggregatedOptionFlows.length > 0
        ? percentile(
            aggregatedOptionFlows.map((f) => f.totalPremium),
            0.95,
          )
        : 0;
    const absNetFlowThreshold =
      aggregatedOptionFlows.length > 0
        ? percentile(
            aggregatedOptionFlows.map((f) => Math.abs(f.netPremium)),
            0.95,
          )
        : 0;

    const volatilityData: VolatilityPoint[] = aggregatedPrices
      .filter((price) => price.volatility != null && Number.isFinite(price.volatility))
      .map((price) => ({
        date: price.date,
        val: price.volatility as number,
        bands:
          price.volatilityMean != null &&
          price.volatilityStd != null &&
          price.volatilityLow != null &&
          price.volatilityHigh != null
            ? {
                mean: price.volatilityMean,
                standardDeviation: price.volatilityStd,
                lowThreshold: price.volatilityLow,
                highThreshold: price.volatilityHigh,
              }
            : null,
      }));
    const rsiData = aggregatedPrices
      .filter((price) => price.rsi != null && Number.isFinite(price.rsi))
      .map((price) => ({ date: price.date, val: price.rsi as number }));
    const dividendYieldData = aggregateLineSeriesByPeriod(
      (divYieldSeries ?? [])
        .filter((point) => Number.isFinite(point.value) && point.time.length > 0)
        .map((point) => ({ date: point.time, val: point.value })),
      timeframe,
    );
    // Dividend yield uses dynamic bands from the latest available history.
    const dividendYieldBands = calculateRollingVolatilityBands(
      dividendYieldData.map((point) => point.val),
      INDICATOR_BAND_WINDOW,
    );
    const dividendYieldPoints = dividendYieldData.map((point, index) => ({
      time: point.date,
      value: point.val,
      bands: dividendYieldBands[index],
    }));

    const rsiByDate = new Map(rsiData.map((point) => [point.date, point.val] as const));
    const volatilityByDate = new Map(
      volatilityData.map((point) => [point.date, point.val] as const),
    );
    const volatilityZoneByDate = new Map(
      volatilityData
        .filter(
          (point): point is VolatilityPoint & { bands: VolatilityBands } => point.bands !== null,
        )
        .map((point) => [point.date, classifyVolatility(point.val, point.bands)] as const),
    );

    const subchartPanes = buildSubchartPanes(chart, container.clientHeight, {
      volatilityVisible,
      rsiVisible,
      volatilityData,
      rsiData,
      dividendYieldPoints,
    });
    const subchartCount = subchartPanes.length;

    let labelFrame: number | null = null;
    let disposed = false;
    const updateSubchartLabels = () => {
      if (disposed) return;

      let top = chart.panes()[0]?.getHeight() ?? 0;
      const labels: SubchartLabel[] = [];
      for (const subchart of subchartPanes) {
        labels.push({
          id: subchart.id,
          label: subchart.label,
          color: subchart.color,
          top: top + 6,
        });
        top += subchart.pane.getHeight();
      }
      setSubchartLabels(labels);
    };
    const scheduleSubchartLabelUpdate = () => {
      if (labelFrame !== null) window.cancelAnimationFrame(labelFrame);
      labelFrame = window.requestAnimationFrame(() => {
        labelFrame = null;
        updateSubchartLabels();
      });
    };
    scheduleSubchartLabelUpdate();

    if (market === "us" && cpRatioVisible && optionSignals && optionSignals.length > 0) {
      addCpRatioOverlay(chart, optionSignals, timeframe, colors.border);
    }

    addOptionFlowHistogram(chart, aggregatedOptionFlows);

    const markers = buildKlineMarkers(
      data.signals,
      aggregatedOptionFlows,
      totalFlowThreshold,
      absNetFlowThreshold,
      timeframe,
    );
    createSeriesMarkers(candlestickSeries, markers);

    const applyVisibleRange = () => {
      if (disposed) return;
      applyKlineVisibleRange(chart, chartDataPoints, timeframe, range);
    };

    let initialRangeApplied = false;
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      applyVisibleRange();
      initialRangeApplied = true;
    }

    const updateLegend = (param: MouseEventParams) => {
      if (disposed) return;
      const next = resolveLegendAndOptionHover(param, {
        candlestickSeries,
        chartDataPoints,
        volatilityVisible,
        rsiVisible,
        volatilityByDate,
        rsiByDate,
        volatilityZoneByDate,
        optionFlowByDate,
      });
      if (!next) return;
      setLegend(next.legend);
      setOptionHover(next.optionHover);
    };

    updateLegend({
      time: undefined,
      point: undefined,
      seriesData: new Map(),
      hoveredSeries: undefined,
      sourceEvent: undefined,
    });
    chart.subscribeCrosshairMove(updateLegend);

    const handleResize = () => {
      if (disposed) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width <= 0 || height <= 0) return;

      chart.applyOptions({ width, height });
      chart
        .panes()[0]
        ?.setHeight(Math.max(MAIN_PANE_HEIGHT, height - subchartCount * SUBCHART_HEIGHT));

      if (!initialRangeApplied && width > 0) {
        initialRangeApplied = true;
        applyVisibleRange();
      }
      scheduleSubchartLabelUpdate();
    };
    window.addEventListener("resize", handleResize);
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    const rafId = window.requestAnimationFrame(() => {
      if (disposed) return;
      if (!initialRangeApplied && container.clientWidth > 0) {
        initialRangeApplied = true;
        handleResize();
        applyVisibleRange();
      }
    });

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      if (labelFrame !== null) window.cancelAnimationFrame(labelFrame);
      window.removeEventListener("resize", handleResize);
      try {
        chart.unsubscribeCrosshairMove(updateLegend);
        chart.remove();
      } catch {
        /* cleanup best-effort */
      }
    };
  }, [
    data,
    maVisible,
    cpRatioVisible,
    rsiVisible,
    volatilityVisible,
    range,
    optionSignals,
    divYieldSeries,
    market,
    timeframe,
    colors.background,
    colors.text,
    colors.grid,
    colors.border,
    isDark,
  ]);

  return {
    chartContainerRef,
    maVisible,
    setMaVisible,
    cpRatioVisible,
    setCpRatioVisible,
    rsiVisible,
    setRsiVisible,
    volatilityVisible,
    setVolatilityVisible,
    timeframe,
    subchartLabels,
    setTimeframe,
    legend,
    optionHover,
  };
}
