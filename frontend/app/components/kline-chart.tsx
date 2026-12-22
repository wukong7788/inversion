import type { Dispatch, SetStateAction } from "react";
import type { OptionIvMetric, OptionSignal } from "~/hooks/kline-chart/types";
import { useKlineChart, type OptionHoverSummary } from "~/hooks/useKlineChart";
import { useChartTheme } from "~/hooks/useChartTheme";
import { formatSignedMoneyShort, formatMoneyShort } from "~/utils/money-format";
import type { VolatilityZone } from "~/utils/volatility";

// Types
export interface PriceData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  rsi?: number;
  volatility?: number;
  volatilityMean?: number;
  volatilityStd?: number;
  volatilityLow?: number;
  volatilityHigh?: number;
}

export interface SignalData {
  rsi: { date: string; price: number; val: number }[];
  dd: { date: string; price: number; val: number; rank?: number }[];
}

export interface ChartData {
  symbol?: string;
  prices: PriceData[];
  signals: SignalData;
  mas?: Record<string, { date: string; val: number }[]>;
  isDataFresh?: boolean;
}

type KlineMarket = "us" | "cn";

export const KlineChart = (props: {
  data: ChartData | null;
  range?: string;
  optionSignals?: OptionSignal[];
  optionIvMetric?: OptionIvMetric;
  divYieldSeries?: { time: string; value: number }[];
  market?: KlineMarket;
}) => {
  const {
    data,
    range = "6m",
    optionSignals,
    optionIvMetric,
    divYieldSeries,
    market = "us",
  } = props;
  const { isDark } = useChartTheme();
  const {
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
    setTimeframe,
    subchartLabels,
    legend,
    optionHover,
  } = useKlineChart(data, range, optionSignals, divYieldSeries, market);

  const divYieldValue =
    divYieldSeries?.find((d) => d.time === legend?.date)?.value ??
    divYieldSeries?.[divYieldSeries.length - 1]?.value;
  const volatilityValue = legend?.volatility;

  if (!data) {
    return <div className="p-10 text-center text-gray-500">No Data Available</div>;
  }

  return (
    <div
      className={`kline-chart-container flex flex-col w-full h-full rounded-lg border overflow-hidden ${
        isDark ? "border-slate-800 bg-slate-950" : "border-slate-200 bg-white"
      }`}
    >
      {/* Top Header Bar: Legend & Controls */}
      <div
        className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5 border-b shrink-0 select-none ${
          isDark ? "bg-slate-900/60 border-slate-800" : "bg-slate-50/70 border-slate-200"
        }`}
      >
        {/* Left: Dynamic Legend (crosshair hover / latest) */}
        {legend ? (
          <ChartLegend
            legend={legend}
            maVisible={maVisible}
            isDark={isDark}
            divYieldValue={divYieldValue}
            volatilityValue={volatilityValue}
            rsiValue={legend?.rsi}
          />
        ) : (
          <div className="font-mono text-xs text-muted-foreground">--</div>
        )}

        {/* Right: Controls (Timeframe & Indicator toggles) */}
        <ChartControls
          maVisible={maVisible}
          setMaVisible={setMaVisible}
          cpRatioVisible={cpRatioVisible}
          setCpRatioVisible={setCpRatioVisible}
          volatilityVisible={volatilityVisible}
          setVolatilityVisible={setVolatilityVisible}
          rsiVisible={rsiVisible}
          setRsiVisible={setRsiVisible}
          showCpRatio={market === "us"}
          timeframe={timeframe}
          setTimeframe={setTimeframe}
          isDark={isDark}
        />
      </div>

      {/* Chart Canvas Area */}
      <div className="relative flex-1 w-full min-h-0">
        <div ref={chartContainerRef} className="kline-chart-touch-area w-full h-full touch-pan-y" />

        {/* Option Flow Legend (appears only when hovering over dates with option signals) */}
        {optionHover && (
          <OptionFlowLegend
            optionHover={optionHover}
            optionIvMetric={optionIvMetric}
            isDark={isDark}
          />
        )}

        {/* Subchart Pane Labels (Volatility / RSI / Dividend Yield) */}
        {subchartLabels.map((subchart) => (
          <div
            key={subchart.id}
            aria-hidden="true"
            className="pointer-events-none absolute left-2 z-10 rounded border px-1.5 py-0.5 text-[11px] font-medium leading-none"
            style={{
              top: `${subchart.top}px`,
              color: subchart.color,
              backgroundColor: isDark ? "rgba(15, 23, 42, 0.85)" : "rgba(255, 255, 255, 0.92)",
              borderColor: `${subchart.color}66`,
            }}
          >
            {subchart.label}
          </div>
        ))}
      </div>
    </div>
  );
};

// --- Sub Components ---

interface LegendProps {
  legend: {
    open: number;
    close: number;
    date: string;
    changePercent: number;
    rsi?: number;
    volatility?: number;
    volatilityZone?: VolatilityZone;
  };
  maVisible: { ma20: boolean; ma60: boolean; ma120: boolean };
  divYieldValue?: number;
}

function formatPercentile(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const normalized = value <= 1 ? value * 100 : value;
  return `${normalized.toFixed(1)}%`;
}

function ChartLegend({
  legend,
  isDark,
  divYieldValue,
  volatilityValue,
  rsiValue,
}: LegendProps & { isDark: boolean; rsiValue?: number; volatilityValue?: number }) {
  const isPositive = legend.changePercent >= 0;
  const changeColor = isPositive ? "#26a69a" : "#ef5350"; // Green for up, red for down
  const changeSign = isPositive ? "+" : "";

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs select-none">
      <span className={`text-[11px] ${isDark ? "text-slate-400" : "text-slate-500"}`}>
        {legend.date}
      </span>
      <span className={`font-bold text-[13px] ${isDark ? "text-slate-100" : "text-slate-900"}`}>
        {legend.close.toFixed(2)}
      </span>
      <span style={{ color: changeColor }} className="font-semibold text-xs">
        {changeSign}
        {legend.changePercent.toFixed(2)}%
      </span>
      {volatilityValue != null && (
        <span style={{ color: "#f59e0b" }} className="text-xs">
          Vol20D {(volatilityValue * 100).toFixed(1)}%
          {formatVolatilityZone(legend.volatilityZone)
            ? ` · ${formatVolatilityZone(legend.volatilityZone)}`
            : ""}
        </span>
      )}
      {rsiValue != null && (
        <span style={{ color: "#8B5CF6" }} className="text-xs">
          RSI14 {rsiValue.toFixed(1)}
        </span>
      )}
      {divYieldValue != null && (
        <span style={{ color: "#22c55e" }} className="text-xs">
          DY {(divYieldValue * 100).toFixed(2)}%
        </span>
      )}
    </div>
  );
}

function formatVolatilityZone(zone?: VolatilityZone): string | null {
  if (zone === "low") return "低";
  if (zone === "high") return "高";
  if (zone === "mid") return "中";
  return null;
}

function OptionFlowLegend({
  optionHover,
  optionIvMetric,
  isDark,
}: {
  optionHover: OptionHoverSummary;
  optionIvMetric?: OptionIvMetric;
  isDark: boolean;
}) {
  const labelColor =
    optionHover.label === "B+"
      ? "#22c55e"
      : optionHover.label === "S+"
        ? "#ef4444"
        : optionHover.label === "RISK"
          ? "#f59e0b"
          : "#94a3b8";
  const riskSide = optionHover.netPremium >= 0 ? "C" : "P";
  const labelText = optionHover.label === "RISK" ? `RISK ${riskSide}` : optionHover.label;
  const ivPercentileText = formatPercentile(optionIvMetric?.ivPercentile);
  const ivRankText = formatPercentile(optionIvMetric?.ivRank);
  return (
    <div
      className={`absolute top-2 left-2 z-10 p-2 rounded pointer-events-none border backdrop-blur-xs shadow-sm ${
        isDark ? "bg-slate-900/80 border-slate-700/60" : "bg-white/90 border-slate-200"
      }`}
      style={{ fontFamily: "monospace" }}
    >
      <div className="text-xs flex items-center gap-2">
        <span style={{ color: labelColor, fontWeight: "bold" }}>{labelText}</span>
        <span style={{ color: optionHover.netPremium >= 0 ? "#22c55e" : "#ef4444" }}>
          Net {formatSignedMoneyShort(optionHover.netPremium)}
        </span>
        <span style={{ color: isDark ? "#cbd5e1" : "#334155" }}>
          Tot {formatMoneyShort(optionHover.totalPremium)}
        </span>
      </div>
      <div className={`text-[11px] mt-1 ${isDark ? "text-slate-300" : "text-slate-700"}`}>
        C% {(optionHover.callRatio * 100).toFixed(0)} | DTE {optionHover.avgDte.toFixed(0)} |
        NearExp {(optionHover.nearExpiryRatio * 100).toFixed(0)}% | N {optionHover.signalCount}
      </div>
      {(ivPercentileText || ivRankText) && (
        <div className={`text-[11px] mt-1 ${isDark ? "text-slate-300" : "text-slate-700"}`}>
          {ivPercentileText ? `IVP ${ivPercentileText}` : "IVP --"}
          {" | "}
          {ivRankText ? `IVR ${ivRankText}` : "IVR --"}
        </div>
      )}
    </div>
  );
}

interface ChartControlsProps {
  maVisible: { ma20: boolean; ma60: boolean; ma120: boolean };
  setMaVisible: Dispatch<SetStateAction<{ ma20: boolean; ma60: boolean; ma120: boolean }>>;
  cpRatioVisible: boolean;
  setCpRatioVisible: Dispatch<SetStateAction<boolean>>;
  volatilityVisible: boolean;
  setVolatilityVisible: Dispatch<SetStateAction<boolean>>;
  rsiVisible: boolean;
  setRsiVisible: Dispatch<SetStateAction<boolean>>;
  showCpRatio: boolean;
  timeframe: "1D" | "1W" | "1M";
  setTimeframe: (value: "1D" | "1W" | "1M") => void;
  isDark: boolean;
}

function ChartControls({
  maVisible,
  setMaVisible,
  cpRatioVisible,
  setCpRatioVisible,
  volatilityVisible,
  setVolatilityVisible,
  rsiVisible,
  setRsiVisible,
  showCpRatio,
  timeframe,
  setTimeframe,
  isDark,
}: ChartControlsProps) {
  const maItems = [
    { key: "ma20", label: "MA20", color: "#FACC15" },
    { key: "ma60", label: "MA60", color: "#A855F7" },
    { key: "ma120", label: "MA120", color: "#22D3EE" },
  ] as const;

  return (
    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
      {/* Timeframe Selector */}
      <div
        className={`flex rounded-sm border overflow-hidden ${isDark ? "bg-gray-800/90 border-gray-700" : "bg-white/90 border-slate-200"}`}
      >
        {(["1D", "1W", "1M"] as const).map((tf) => (
          <button
            key={tf}
            onClick={() => setTimeframe(tf)}
            className={`px-2 py-0.5 text-xs font-medium transition-all ${
              timeframe === tf
                ? "bg-teal-500 text-white"
                : isDark
                  ? "text-gray-400 hover:text-white hover:bg-gray-700"
                  : "text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            }`}
          >
            {tf === "1D" ? "日K" : tf === "1W" ? "周K" : "月K"}
          </button>
        ))}
      </div>

      {/* CP Ratio Toggle - available for US options data only */}
      {showCpRatio && (
        <button
          onClick={() => setCpRatioVisible((prev) => !prev)}
          className={`px-2 py-0.5 text-xs rounded border transition-all ${
            cpRatioVisible
              ? isDark
                ? "bg-gray-800 text-white border-gray-700"
                : "bg-slate-100 text-slate-900 border-slate-300"
              : isDark
                ? "bg-transparent text-gray-500 border-gray-800"
                : "bg-transparent text-slate-500 border-slate-300"
          }`}
          style={{ borderColor: cpRatioVisible ? "#F472B6" : "" }}
        >
          <span style={{ color: cpRatioVisible ? "#F472B6" : "inherit" }}>●</span> C/P 5日
        </button>
      )}

      {/* Realized volatility toggle */}
      <button
        onClick={() => setVolatilityVisible((prev) => !prev)}
        className={`px-2 py-0.5 text-xs rounded border transition-all ${
          volatilityVisible
            ? isDark
              ? "bg-gray-800 text-white border-gray-700"
              : "bg-slate-100 text-slate-900 border-slate-300"
            : isDark
              ? "bg-transparent text-gray-500 border-gray-800"
              : "bg-transparent text-slate-500 border-slate-300"
        }`}
        style={{ borderColor: volatilityVisible ? "#F59E0B" : "" }}
      >
        <span style={{ color: volatilityVisible ? "#F59E0B" : "inherit" }}>●</span> 波动率20D
      </button>

      {/* RSI toggle */}
      <button
        onClick={() => setRsiVisible((prev) => !prev)}
        className={`px-2 py-0.5 text-xs rounded border transition-all ${
          rsiVisible
            ? isDark
              ? "bg-gray-800 text-white border-gray-700"
              : "bg-slate-100 text-slate-900 border-slate-300"
            : isDark
              ? "bg-transparent text-gray-500 border-gray-800"
              : "bg-transparent text-slate-500 border-slate-300"
        }`}
        style={{ borderColor: rsiVisible ? "#8B5CF6" : "" }}
      >
        <span style={{ color: rsiVisible ? "#8B5CF6" : "inherit" }}>●</span> RSI14
      </button>

      {/* MA Toggles */}
      {maItems.map((item) => (
        <button
          key={item.key}
          onClick={() => setMaVisible((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
          className={`px-2 py-0.5 text-xs rounded border transition-all ${
            maVisible[item.key]
              ? isDark
                ? "bg-gray-800 text-white border-gray-700"
                : "bg-slate-100 text-slate-900 border-slate-300"
              : isDark
                ? "bg-transparent text-gray-500 border-gray-800"
                : "bg-transparent text-slate-500 border-slate-300"
          }`}
          style={{
            borderColor: maVisible[item.key] ? item.color : "",
          }}
        >
          <span style={{ color: maVisible[item.key] ? item.color : "inherit" }}>●</span>{" "}
          {item.label}
        </button>
      ))}
    </div>
  );
}
