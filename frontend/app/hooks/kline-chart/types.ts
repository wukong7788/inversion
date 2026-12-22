import type { VolatilityBands, VolatilityZone } from "~/utils/volatility";

export interface OptionSignal {
  date: string;
  strike: number;
  premium: number;
  oiChange: number;
  isCall: boolean;
  expiry: string;
  tier: number;
}

export interface OptionIvMetric {
  symbol: string;
  tradeDate: string | null;
  ivPercentile: number | null;
  ivRank: number | null;
  ivHvRatio: number | null;
  impliedVol30d: number | null;
  callPutRatio: number | null;
}

export interface SubchartLabel {
  id: "volatility" | "rsi" | "dividend-yield";
  label: string;
  color: string;
  top: number;
}

export interface SubchartPane {
  id: SubchartLabel["id"];
  label: string;
  color: string;
  pane: { getHeight: () => number };
}

export interface VolatilityPoint {
  date: string;
  val: number;
  bands: VolatilityBands | null;
}

export interface DividendYieldPoint {
  time: string;
  value: number;
  bands: VolatilityBands | null;
}

export interface MaVisibilityState {
  ma20: boolean;
  ma60: boolean;
  ma120: boolean;
}

export interface KlineLegendState {
  open: number;
  close: number;
  date: string;
  changePercent: number;
  rsi?: number;
  volatility?: number;
  volatilityZone?: VolatilityZone;
}
