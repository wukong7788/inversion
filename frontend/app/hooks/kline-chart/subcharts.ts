import {
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPaneApi,
  type Time,
} from "lightweight-charts";
import { classifyVolatility, type VolatilityBands } from "~/utils/volatility";
import type { DividendYieldPoint, SubchartPane, VolatilityPoint } from "./types";

export const MAIN_PANE_HEIGHT = 240;
export const SUBCHART_HEIGHT = 80;
export const INDICATOR_BAND_WINDOW = 252;

const VOLATILITY_ZONE_COLORS = {
  low: "#22C55E",
  mid: "#F59E0B",
  high: "#EF4444",
} as const;

const BAND_LINE_SPECS: ReadonlyArray<{
  key: keyof VolatilityBands;
  color: string;
  lineStyle: LineStyle;
}> = [
  { key: "lowThreshold", color: "#22C55E", lineStyle: LineStyle.Dotted },
  { key: "mean", color: "#FACC15", lineStyle: LineStyle.Dashed },
  { key: "highThreshold", color: "#EF4444", lineStyle: LineStyle.Dotted },
];

function addIndicatorBandLines<T extends { bands: VolatilityBands | null }>(
  pane: IPaneApi<Time>,
  points: T[],
  getTime: (point: T) => Time,
): void {
  const withBands = points.filter(
    (point): point is T & { bands: VolatilityBands } => point.bands !== null,
  );
  if (withBands.length === 0) return;

  for (const spec of BAND_LINE_SPECS) {
    const series = pane.addSeries(LineSeries, {
      color: spec.color,
      lineWidth: 1,
      lineStyle: spec.lineStyle,
      crosshairMarkerVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    series.setData(
      withBands.map((point) => ({
        time: getTime(point),
        value: point.bands[spec.key],
      })),
    );
  }
}

function addVolatilitySubchart(chart: IChartApi, volatilityData: VolatilityPoint[]): SubchartPane {
  // Volatility belongs in its own pane. Using a custom price scale on the
  // main pane makes the indicator overlap the candles and other overlays.
  const volatilityPane = chart.addPane();
  volatilityPane.setHeight(SUBCHART_HEIGHT);
  const volatilitySeries = volatilityPane.addSeries(LineSeries, {
    color: "#F59E0B",
    lineWidth: 2,
    crosshairMarkerVisible: true,
    priceLineVisible: false,
    lastValueVisible: true,
    priceFormat: {
      type: "custom",
      formatter: (value: number) => `${(value * 100).toFixed(1)}%`,
    },
  });
  volatilitySeries.setData(
    volatilityData.map((point) => ({
      time: point.date as Time,
      value: point.val,
      color: point.bands
        ? VOLATILITY_ZONE_COLORS[classifyVolatility(point.val, point.bands)]
        : "#F59E0B",
    })),
  );

  addIndicatorBandLines(volatilityPane, volatilityData, (point) => point.date as Time);

  volatilityPane.priceScale("right").applyOptions({
    visible: true,
    borderColor: "#F59E0B",
    scaleMargins: { top: 0.12, bottom: 0.12 },
  });
  return {
    id: "volatility",
    label: "波动率 20D",
    color: "#F59E0B",
    pane: volatilityPane,
  };
}

function addRsiSubchart(chart: IChartApi, rsiData: { date: string; val: number }[]): SubchartPane {
  const rsiPane = chart.addPane();
  rsiPane.setHeight(SUBCHART_HEIGHT);
  const rsiSeries = rsiPane.addSeries(LineSeries, {
    color: "#8B5CF6",
    lineWidth: 2,
    crosshairMarkerVisible: true,
    priceLineVisible: false,
    lastValueVisible: true,
    priceFormat: {
      type: "custom",
      formatter: (value: number) => value.toFixed(1),
    },
  });
  rsiSeries.setData(rsiData.map((point) => ({ time: point.date as Time, value: point.val })));

  const addReferenceLine = (value: number, color: string) => {
    const series = rsiPane.addSeries(LineSeries, {
      color,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      crosshairMarkerVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    series.setData(rsiData.map((point) => ({ time: point.date as Time, value })));
  };

  addReferenceLine(30, "#22C55E");
  addReferenceLine(70, "#EF4444");
  rsiPane.priceScale("right").applyOptions({
    visible: true,
    borderColor: "#8B5CF6",
    scaleMargins: { top: 0.12, bottom: 0.12 },
  });
  return { id: "rsi", label: "RSI 14", color: "#8B5CF6", pane: rsiPane };
}

function addDividendYieldSubchart(
  chart: IChartApi,
  dividendYieldPoints: DividendYieldPoint[],
): SubchartPane {
  // Dividend yield is an indicator, not a price series. Keep it in its
  // own pane so its percentage scale cannot distort or cover the candles.
  const dividendYieldPane = chart.addPane();
  dividendYieldPane.setHeight(SUBCHART_HEIGHT);
  const dividendYieldSeries = dividendYieldPane.addSeries(LineSeries, {
    color: "#22c55e",
    lineWidth: 2,
    crosshairMarkerVisible: true,
    priceLineVisible: false,
    lastValueVisible: true,
    priceFormat: {
      type: "custom",
      formatter: (value: number) => `${(value * 100).toFixed(1)}%`,
    },
  });
  dividendYieldSeries.setData(
    dividendYieldPoints.map((point) => ({
      time: point.time as Time,
      value: point.value,
      color: point.bands
        ? VOLATILITY_ZONE_COLORS[classifyVolatility(point.value, point.bands)]
        : "#22c55e",
    })),
  );

  addIndicatorBandLines(dividendYieldPane, dividendYieldPoints, (point) => point.time as Time);

  dividendYieldPane.priceScale("right").applyOptions({
    visible: true,
    borderColor: "#22c55e",
    scaleMargins: { top: 0.12, bottom: 0.12 },
  });
  return {
    id: "dividend-yield",
    label: "股息率 TTM",
    color: "#22c55e",
    pane: dividendYieldPane,
  };
}

/**
 * Create visible indicator subchart panes (volatility, RSI, dividend yield) and size the main pane.
 */
export function buildSubchartPanes(
  chart: IChartApi,
  containerHeight: number,
  options: {
    volatilityVisible: boolean;
    rsiVisible: boolean;
    volatilityData: VolatilityPoint[];
    rsiData: { date: string; val: number }[];
    dividendYieldPoints: DividendYieldPoint[];
  },
): SubchartPane[] {
  const subchartPanes: SubchartPane[] = [];

  if (options.volatilityVisible && options.volatilityData.length > 0) {
    subchartPanes.push(addVolatilitySubchart(chart, options.volatilityData));
  }
  if (options.rsiVisible && options.rsiData.length > 0) {
    subchartPanes.push(addRsiSubchart(chart, options.rsiData));
  }
  if (options.dividendYieldPoints.length > 0) {
    subchartPanes.push(addDividendYieldSubchart(chart, options.dividendYieldPoints));
  }

  chart
    .panes()[0]
    ?.setHeight(
      Math.max(MAIN_PANE_HEIGHT, containerHeight - subchartPanes.length * SUBCHART_HEIGHT),
    );

  return subchartPanes;
}
