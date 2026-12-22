import type { OptionSignal } from "~/hooks/kline-chart/types";

export type KlineTimeframe = "1D" | "1W" | "1M";

export interface DailyOptionFlow {
  date: string;
  callPremium: number;
  putPremium: number;
  totalPremium: number;
  netPremium: number;
  bias: number;
  signalCount: number;
  strength: number;
  avgDte: number;
  nearExpiryRatio: number;
  callRatio: number;
}

export interface OptionHoverSummary {
  label: "B+" | "S+" | "RISK" | "MIX";
  date: string;
  netPremium: number;
  totalPremium: number;
  signalCount: number;
  strength: number;
  callRatio: number;
  nearExpiryRatio: number;
  avgDte: number;
}

export interface AggregatablePricePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  rsi?: number | null;
  volatility?: number | null;
  volatilityMean?: number | null;
  volatilityStd?: number | null;
  volatilityLow?: number | null;
  volatilityHigh?: number | null;
}

/**
 * Map a YYYY-MM-DD date string to its ISO week Monday or month start key.
 */
export function mapDateToPeriodKey(dateStr: string, timeframe: KlineTimeframe): string {
  if (timeframe === "1D") return dateStr;
  const date = new Date(dateStr);
  if (timeframe === "1W") {
    const day = date.getUTCDay();
    const diff = date.getUTCDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), diff));
    return monday.toISOString().split("T")[0];
  }
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function aggregatePricePeriod<T extends AggregatablePricePoint>(
  periodData: T[],
  periodKey: string,
): T {
  const open = periodData[0].open;
  const close = periodData[periodData.length - 1].close;
  const high = Math.max(...periodData.map((p) => p.high));
  const low = Math.min(...periodData.map((p) => p.low));
  const latest = periodData[periodData.length - 1];

  return {
    ...latest,
    date: periodKey,
    open,
    high,
    low,
    close,
  };
}

/**
 * Aggregate OHLC price bars for client-side timeframe switching (1D / 1W / 1M).
 */
export function aggregatePriceData<T extends AggregatablePricePoint>(
  prices: T[],
  timeframe: KlineTimeframe,
): T[] {
  if (timeframe === "1D" || prices.length === 0) return prices;

  const aggregated: T[] = [];
  let currentPeriod: T[] = [];
  let currentPeriodKey = "";

  for (const price of prices) {
    const periodKey = mapDateToPeriodKey(price.date, timeframe);
    if (periodKey !== currentPeriodKey) {
      if (currentPeriod.length > 0) {
        aggregated.push(aggregatePricePeriod(currentPeriod, currentPeriodKey));
      }
      currentPeriod = [price];
      currentPeriodKey = periodKey;
    } else {
      currentPeriod.push(price);
    }
  }

  if (currentPeriod.length > 0) {
    aggregated.push(aggregatePricePeriod(currentPeriod, currentPeriodKey));
  }

  return aggregated;
}

/**
 * Aggregate scalar time series points by taking the arithmetic mean per period.
 */
export function aggregateLineSeriesByPeriod(
  series: { date: string; val: number }[],
  timeframe: KlineTimeframe,
): { date: string; val: number }[] {
  if (timeframe === "1D" || series.length === 0) return series;

  const aggregated: { date: string; val: number }[] = [];
  let currentPeriod: { date: string; val: number }[] = [];
  let currentPeriodKey = "";

  const flushPeriod = (periodData: { date: string; val: number }[], periodKey: string) => {
    const avg = periodData.reduce((sum, p) => sum + p.val, 0) / periodData.length;
    return { date: periodKey, val: avg };
  };

  for (const point of series) {
    const periodKey = mapDateToPeriodKey(point.date, timeframe);
    if (periodKey !== currentPeriodKey) {
      if (currentPeriod.length > 0) {
        aggregated.push(flushPeriod(currentPeriod, currentPeriodKey));
      }
      currentPeriod = [point];
      currentPeriodKey = periodKey;
    } else {
      currentPeriod.push(point);
    }
  }

  if (currentPeriod.length > 0) {
    aggregated.push(flushPeriod(currentPeriod, currentPeriodKey));
  }
  return aggregated;
}

/**
 * Compute an empirical percentile value using floor index selection.
 */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

/**
 * Clamp a numeric value to [min, max].
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Compute population z-scores for a numeric array (falling back to std = 1 when flat).
 */
export function zScores(values: number[]): number[] {
  if (values.length === 0) return [];
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) * (v - mean), 0) / values.length;
  const std = Math.sqrt(variance) || 1;
  return values.map((v) => (v - mean) / std);
}

/**
 * Compute non-negative days to expiry between signal date and option expiry date.
 */
export function getDayDiff(expiryDate: string, signalDate: string): number {
  const expiry = new Date(`${expiryDate}T00:00:00Z`);
  const signal = new Date(`${signalDate}T00:00:00Z`);
  return Math.max(0, Math.round((expiry.getTime() - signal.getTime()) / (1000 * 60 * 60 * 24)));
}

/**
 * Classify an aggregated option flow row into a directional or near-expiry risk badge.
 */
export function toOptionLabel(flow: DailyOptionFlow): "B+" | "S+" | "RISK" | "MIX" {
  const hasStress = flow.nearExpiryRatio >= 0.3;
  if (hasStress) return "RISK";
  if (flow.netPremium > 0) return "B+";
  if (flow.netPremium < 0) return "S+";
  return "MIX";
}

/**
 * Project a DailyOptionFlow record into the UI hover summary shape.
 */
export function toOptionHoverSummary(flow: DailyOptionFlow): OptionHoverSummary {
  return {
    label: toOptionLabel(flow),
    date: flow.date,
    netPremium: flow.netPremium,
    totalPremium: flow.totalPremium,
    signalCount: flow.signalCount,
    strength: flow.strength,
    callRatio: flow.callRatio,
    nearExpiryRatio: flow.nearExpiryRatio,
    avgDte: flow.avgDte,
  };
}

/**
 * Aggregate raw option flow signals into period buckets with composite strength z-scores.
 */
export function aggregateOptionFlows(
  optionSignals: OptionSignal[],
  timeframe: KlineTimeframe,
): DailyOptionFlow[] {
  const byDate = new Map<
    string,
    {
      callPremium: number;
      putPremium: number;
      signalCount: number;
      nearExpiryCount: number;
      dteSum: number;
    }
  >();

  optionSignals.forEach((signal) => {
    const key = mapDateToPeriodKey(signal.date, timeframe);
    const row = byDate.get(key) ?? {
      callPremium: 0,
      putPremium: 0,
      signalCount: 0,
      nearExpiryCount: 0,
      dteSum: 0,
    };
    const premium = Math.max(0, Number(signal.premium) || 0);
    const dte = getDayDiff(signal.expiry, signal.date);
    if (signal.isCall) row.callPremium += premium;
    else row.putPremium += premium;
    row.signalCount += 1;
    row.dteSum += dte;
    if (dte <= 7) row.nearExpiryCount += 1;
    byDate.set(key, row);
  });

  const flows: DailyOptionFlow[] = Array.from(byDate.entries())
    .map(([date, row]) => {
      const totalPremium = row.callPremium + row.putPremium;
      const netPremium = row.callPremium - row.putPremium;
      const bias = totalPremium > 0 ? netPremium / totalPremium : 0;
      const nearExpiryRatio = row.signalCount > 0 ? row.nearExpiryCount / row.signalCount : 0;
      const avgDte = row.signalCount > 0 ? row.dteSum / row.signalCount : 0;
      const callRatio = totalPremium > 0 ? row.callPremium / totalPremium : 0;
      return {
        date,
        callPremium: row.callPremium,
        putPremium: row.putPremium,
        totalPremium,
        netPremium,
        bias,
        signalCount: row.signalCount,
        strength: 0,
        avgDte,
        nearExpiryRatio,
        callRatio,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const amountScores = zScores(flows.map((f) => Math.log1p(f.totalPremium)));
  const biasScores = zScores(flows.map((f) => Math.abs(f.bias)));
  flows.forEach((flow, i) => {
    flow.strength = clamp(0.6 * amountScores[i] + 0.4 * biasScores[i], -3, 3);
  });

  return flows;
}
