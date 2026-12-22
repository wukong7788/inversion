const TRADING_DAYS_PER_YEAR = 252;

export type VolatilityZone = "low" | "mid" | "high";

export interface VolatilityBands {
  mean: number;
  standardDeviation: number;
  lowThreshold: number;
  highThreshold: number;
}

/**
 * Calculate rolling annualized realized volatility from simple daily returns.
 * Values are ratios (0.20 = 20%) and are null until a complete window exists.
 */
export function calculateRealizedVolatility(closes: number[], period = 20): (number | null)[] {
  const volatility = new Array<number | null>(closes.length).fill(null);
  if (period <= 1 || closes.length <= period) return volatility;

  const returns = new Array<number | null>(closes.length).fill(null);
  for (let i = 1; i < closes.length; i++) {
    const previous = closes[i - 1];
    const current = closes[i];
    if (Number.isFinite(previous) && Number.isFinite(current) && previous > 0 && current > 0) {
      returns[i] = current / previous - 1;
    }
  }

  let sum = 0;
  let sumSquares = 0;
  let validRunLength = 0;

  for (let i = 1; i < returns.length; i++) {
    const current = returns[i];
    if (current === null) {
      sum = 0;
      sumSquares = 0;
      validRunLength = 0;
      continue;
    }

    sum += current;
    sumSquares += current * current;
    validRunLength += 1;

    if (validRunLength > period) {
      const outgoing = returns[i - period];
      if (outgoing == null) {
        sum = 0;
        sumSquares = 0;
        validRunLength = 0;
        continue;
      }
      sum -= outgoing;
      sumSquares -= outgoing * outgoing;
      validRunLength = period;
    }

    if (validRunLength === period) {
      // Match pandas rolling(...).std() used by the data feature pipeline:
      // sample standard deviation (ddof=1), annualized by sqrt(252).
      const variance = Math.max(0, (sumSquares - (sum * sum) / period) / (period - 1));
      volatility[i] = Math.sqrt(variance) * Math.sqrt(TRADING_DAYS_PER_YEAR);
    }
  }

  return volatility;
}

/**
 * Build stable low/mid/high thresholds from the displayed volatility history.
 * The thresholds are mean +/- one sample standard deviation.
 */
export function calculateVolatilityBands(values: number[]): VolatilityBands | null {
  const finiteValues = values.filter((value) => Number.isFinite(value));
  if (finiteValues.length < 2) return null;

  const mean = finiteValues.reduce((sum, value) => sum + value, 0) / finiteValues.length;
  const squaredDeviation = finiteValues.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const standardDeviation = Math.sqrt(squaredDeviation / (finiteValues.length - 1));

  return {
    mean,
    standardDeviation,
    lowThreshold: Math.max(0, mean - standardDeviation),
    highThreshold: mean + standardDeviation,
  };
}

/**
 * Calculate an expanding-then-rolling mean +/- one sample standard deviation band.
 * The band starts after two valid observations, then uses the latest `window`
 * observations once that full rolling window is available.
 */
export function calculateRollingVolatilityBands(
  values: number[],
  window = 252,
): (VolatilityBands | null)[] {
  const bands = new Array<VolatilityBands | null>(values.length).fill(null);
  if (window <= 1) return bands;

  let sum = 0;
  let sumSquares = 0;
  let validRunLength = 0;

  for (let i = 0; i < values.length; i++) {
    const current = values[i];
    if (!Number.isFinite(current)) {
      sum = 0;
      sumSquares = 0;
      validRunLength = 0;
      continue;
    }

    sum += current;
    sumSquares += current * current;
    validRunLength += 1;

    if (validRunLength > window) {
      const outgoing = values[i - window];
      if (!Number.isFinite(outgoing)) {
        sum = 0;
        sumSquares = 0;
        validRunLength = 0;
        continue;
      }
      sum -= outgoing;
      sumSquares -= outgoing * outgoing;
      validRunLength = window;
    }

    if (validRunLength >= 2) {
      const sampleCount = Math.min(validRunLength, window);
      const mean = sum / sampleCount;
      const variance = Math.max(0, (sumSquares - (sum * sum) / sampleCount) / (sampleCount - 1));
      const standardDeviation = Math.sqrt(variance);
      bands[i] = {
        mean,
        standardDeviation,
        lowThreshold: Math.max(0, mean - standardDeviation),
        highThreshold: mean + standardDeviation,
      };
    }
  }

  return bands;
}

export function classifyVolatility(value: number, bands: VolatilityBands): VolatilityZone {
  if (value < bands.lowThreshold) return "low";
  if (value > bands.highThreshold) return "high";
  return "mid";
}
