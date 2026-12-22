import type { Time } from "lightweight-charts";
import type { OptionSignal } from "~/hooks/kline-chart/types";

/**
 * Calculates the Close/Put Premium Ratio 5-day Moving Average series data.
 */
export function calculateCPRatioSeries(
  optionSignals: OptionSignal[],
): { time: Time; value: number }[] {
  const cpRatioData: { time: Time; value: number }[] = [];

  // Group by date and calculate Call/Put premium ratio
  const ratioByDate = new Map<string, { call: number; put: number }>();
  optionSignals.forEach((s) => {
    if (!ratioByDate.has(s.date)) ratioByDate.set(s.date, { call: 0, put: 0 });
    const entry = ratioByDate.get(s.date)!;
    if (s.isCall) entry.call += s.premium;
    else entry.put += s.premium;
  });

  // Calculate daily ratios first
  const dailyRatios: { date: string; ratio: number }[] = [];
  ratioByDate.forEach((v, date) => {
    const ratio = v.put > 0 ? v.call / v.put : v.call > 0 ? 10 : 1;
    // Cap ratio at 10 to avoid graph squashing
    dailyRatios.push({ date, ratio: Math.min(ratio, 10) });
  });

  // Sort by date
  dailyRatios.sort((a, b) => a.date.localeCompare(b.date));

  // Calculate 5-day moving average
  const MA_PERIOD = 5;
  for (let i = 0; i < dailyRatios.length; i++) {
    const start = Math.max(0, i - MA_PERIOD + 1);
    const window = dailyRatios.slice(start, i + 1);
    const avg = window.reduce((sum, r) => sum + r.ratio, 0) / window.length;
    cpRatioData.push({ time: dailyRatios[i].date as Time, value: avg });
  }

  return cpRatioData;
}
