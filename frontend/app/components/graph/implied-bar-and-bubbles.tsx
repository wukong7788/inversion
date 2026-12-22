import { useEffect, useMemo, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import type {
  ImpliedExpectationsView,
  ThesisContractView,
  ThesisPillarView,
  ValuationVerdict,
} from "./types";

function formatUsdBillions(billions: number): string {
  if (!Number.isFinite(billions)) return "$0B";
  if (Math.abs(billions) >= 1000) {
    return `$${(billions / 1000).toFixed(2)}T`;
  }
  return `$${billions.toFixed(0)}B`;
}

function resolveValuationBadge(imp: ImpliedExpectationsView): {
  verdict: ValuationVerdict;
  label: string;
  dotClass: string;
  stripClass: string;
  headlineMetric: string;
  detailLine: string;
} {
  const pLo = imp.fairPriceBandUsd
    ? Math.min(imp.fairPriceBandUsd[0], imp.fairPriceBandUsd[1])
    : null;
  const pHi = imp.fairPriceBandUsd
    ? Math.max(imp.fairPriceBandUsd[0], imp.fairPriceBandUsd[1])
    : null;
  const hasValidPriceBand =
    pLo !== null && pHi !== null && Number.isFinite(pLo) && Number.isFinite(pHi) && pHi > 0;

  let verdict: ValuationVerdict = imp.valuationVerdict ?? "fair";
  if (!imp.valuationVerdict) {
    if (hasValidPriceBand && pLo !== null && pHi !== null) {
      const span = Math.max(0, pHi - pLo);
      if (imp.priceUsd < pLo * 0.95) verdict = "undervalued";
      else if (imp.priceUsd > pHi * 1.1) verdict = "overvalued";
      else if (imp.priceUsd > pLo + span * 0.72) verdict = "stretched";
      else if (imp.priceUsd < pLo + span * 0.28) verdict = "attractive";
      else verdict = "fair";
    } else {
      const cLo = Math.min(imp.firstPrinciplesCagrBand[0], imp.firstPrinciplesCagrBand[1]);
      const cHi = Math.max(imp.firstPrinciplesCagrBand[0], imp.firstPrinciplesCagrBand[1]);
      if (imp.implied5yRevCagrPct < cLo - 1.5) verdict = "undervalued";
      else if (imp.implied5yRevCagrPct <= cLo) verdict = "attractive";
      else if (imp.implied5yRevCagrPct > cHi + 4.0) verdict = "overvalued";
      else if (imp.implied5yRevCagrPct > cHi) verdict = "stretched";
      else verdict = "fair";
    }
  }

  const cLo = Math.min(imp.firstPrinciplesCagrBand[0], imp.firstPrinciplesCagrBand[1]);
  const cHi = Math.max(imp.firstPrinciplesCagrBand[0], imp.firstPrinciplesCagrBand[1]);
  const headlineMetric =
    hasValidPriceBand && pLo !== null && pHi !== null
      ? `现价 $${imp.priceUsd.toFixed(2)} vs 原子公允 $${pLo.toFixed(0)}–$${pHi.toFixed(0)}`
      : imp.implied5yRevCagrPct > cHi
        ? `隐含 CAGR 高于原子上限 +${(imp.implied5yRevCagrPct - cHi).toFixed(1)}pp`
        : imp.implied5yRevCagrPct < cLo
          ? `隐含 CAGR 低于原子下限 ${(imp.implied5yRevCagrPct - cLo).toFixed(1)}pp`
          : "隐含 CAGR 位于原子区间内";

  switch (verdict) {
    case "undervalued":
      return {
        verdict,
        label: "明显低估 · 安全边际充足",
        dotClass: "bg-emerald-500",
        stripClass:
          "bg-emerald-50/60 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200",
        headlineMetric,
        detailLine: "当前股价定价显著低于第一性原理区间下沿，隐含预期较保守。",
      };
    case "attractive":
      return {
        verdict,
        label: "合理偏低 · 接近低估下沿",
        dotClass: "bg-emerald-500",
        stripClass:
          "bg-emerald-50/45 text-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-300",
        headlineMetric,
        detailLine: "当前股价已计价偏保守，具备一定赔率保护。",
      };
    case "stretched":
      return {
        verdict,
        label: "合理偏贵 · 位于公允上沿",
        dotClass: "bg-amber-500",
        stripClass: "bg-amber-50/60 text-amber-900 dark:bg-amber-950/25 dark:text-amber-200",
        headlineMetric,
        detailLine: "现价仍接近或贴近原子公允上沿，尚未进入明显低估安全区。",
      };
    case "overvalued":
      return {
        verdict,
        label: "显著高估 · 隐含预期透支",
        dotClass: "bg-rose-500",
        stripClass: "bg-rose-50/60 text-rose-900 dark:bg-rose-950/30 dark:text-rose-200",
        headlineMetric,
        detailLine: "市场隐含的增长/利润率门槛明显超过原子测算上限。",
      };
    default:
      return {
        verdict: "fair",
        label: "定价中性 · 处于合理区间",
        dotClass: "bg-slate-400",
        stripClass: "bg-slate-50/70 text-slate-700 dark:bg-slate-900/40 dark:text-slate-200",
        headlineMetric,
        detailLine: "现价隐含预期落入第一性原理测算区间内部，赔率中性。",
      };
  }
}

function tierFill(tier: ThesisPillarView["tier"]): string {
  switch (tier) {
    case "S":
      return "#06b6d4";
    case "A":
      return "#10b981";
    case "B":
      return "#64748b";
    default:
      return "#94a3b8";
  }
}

function BulletGauge({
  label,
  helper,
  implied,
  historical,
  band,
  floorAtZero = false,
  unit = "%",
}: {
  label: string;
  helper: string;
  implied: number;
  historical: number | null;
  band: [number, number];
  floorAtZero?: boolean;
  unit?: string;
}) {
  const bLo = Math.min(band[0], band[1]);
  const bHi = Math.max(band[0], band[1]);
  const points = [implied, bLo, bHi, ...(historical !== null ? [historical] : [])].filter((v) =>
    Number.isFinite(v),
  );
  const safePoints = points.length > 0 ? points : [0, 20];
  const rawMin = Math.min(...safePoints);
  const rawMax = Math.max(...safePoints);
  const min =
    rawMin < 0
      ? Math.floor((rawMin - 5) / 5) * 5
      : floorAtZero
        ? 0
        : Math.max(0, Math.floor((rawMin - 5) / 5) * 5);
  const max = Math.max(min + 10, Math.ceil((rawMax + 5) / 5) * 5);
  const span = Math.max(1, max - min);
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - min) / span) * 100));
  const rawLeft = pct(bLo);
  const rawRight = pct(bHi);
  const rawWidth = Math.max(0, rawRight - rawLeft);
  const bandWidth = Math.max(4, rawWidth);
  const bandLeft = rawWidth < 4 ? Math.max(0, Math.min(96, (rawLeft + rawRight) / 2 - 2)) : rawLeft;
  const impliedPos = pct(implied);
  const histPos = historical !== null ? pct(historical) : null;

  const deltaMeta =
    implied > bHi
      ? {
          text: `高于上限 +${(implied - bHi).toFixed(1)}pp`,
          cls: "text-rose-700 dark:text-rose-300",
        }
      : implied < bLo
        ? {
            text: `低于下限 -${(bLo - implied).toFixed(1)}pp`,
            cls: "text-cyan-700 dark:text-cyan-300",
          }
        : {
            text: "处于区间内",
            cls: "text-emerald-700 dark:text-emerald-300",
          };

  const ticks = [0, 1, 2, 3].map((i) => Math.round(min + (span * i) / 3));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <div className="min-w-0">
          <span className="font-semibold text-slate-800 dark:text-slate-100">{label}</span>
          <span className="ml-2 text-[11px] text-slate-500 dark:text-slate-400">{helper}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
          <span className="text-amber-600 dark:text-amber-400 font-semibold">
            隐含 {implied.toFixed(1)}
            {unit}
          </span>
          {historical !== null && (
            <>
              <span>·</span>
              <span>
                实际 {historical.toFixed(1)}
                {unit}
              </span>
            </>
          )}
          <span>·</span>
          <span className="text-cyan-700 dark:text-cyan-300">
            原子 {bLo.toFixed(1)}–{bHi.toFixed(1)}
            {unit}
          </span>
          <span>·</span>
          <span className={cn("font-medium", deltaMeta.cls)}>{deltaMeta.text}</span>
        </div>
      </div>

      <div className="relative h-5 rounded-full bg-slate-200/70 dark:bg-slate-800/80 overflow-hidden">
        <div
          className="absolute top-1 bottom-1 rounded-full bg-cyan-500/30 border border-cyan-500/60"
          style={{ left: `${bandLeft}%`, width: `${bandWidth}%` }}
          title="Stage 1 第一性原理原子测算区间"
        />
        {histPos !== null && (
          <div
            className="absolute top-0.5 bottom-0.5 w-1 rounded-full bg-slate-600 dark:bg-slate-200"
            style={{ left: `calc(${histPos}% - 2px)` }}
            title={`最新实际: ${historical?.toFixed(1)}${unit}`}
          />
        )}
        <div
          className="absolute top-0 bottom-0 w-1.5 rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.8)]"
          style={{ left: `calc(${impliedPos}% - 3px)` }}
          title={`当前股价隐含门槛: ${implied.toFixed(1)}${unit}`}
        />
      </div>

      <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400 px-0.5">
        {ticks.map((t, i) => (
          <span key={i}>
            {t}
            {unit}
          </span>
        ))}
      </div>
    </div>
  );
}

interface PositionedBubble {
  pillar: ThesisPillarView;
  cx: number;
  cy: number;
  r: number;
  labelX: number;
  labelY: number;
  displaced: boolean;
}

export function ImpliedBarAndBubbles({ thesis }: { thesis: ThesisContractView }) {
  const [selectedPillarId, setSelectedPillarId] = useState<string | null>(
    thesis.theses[0]?.id ?? null,
  );
  const [hoveredPillarId, setHoveredPillarId] = useState<string | null>(null);
  const [verdictExpanded, setVerdictExpanded] = useState(false);

  useEffect(() => {
    setSelectedPillarId(thesis.theses[0]?.id ?? null);
    setHoveredPillarId(null);
    setVerdictExpanded(false);
  }, [thesis.symbol, thesis.fiscalPeriod, thesis.status]);

  const activePillarId = hoveredPillarId ?? selectedPillarId ?? thesis.theses[0]?.id ?? null;
  const imp = thesis.impliedExpectations;
  const verdictMeta = imp ? resolveValuationBadge(imp) : null;

  const width = 460;
  const height = 232;
  const padL = 38;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxGrowth = Math.max(
    50,
    ...thesis.theses.map((t) => Math.ceil((t.expectedGrowthPct + 12) / 10) * 10),
  );
  const yStep = maxGrowth > 80 ? 30 : maxGrowth > 50 ? 20 : 15;
  const yTicks: number[] = [];
  for (let tick = 0; tick <= maxGrowth; tick += yStep) {
    yTicks.push(tick);
  }
  const xScale = (share: number) =>
    padL + Math.sqrt(Math.max(0, Math.min(100, share)) / 100) * plotW;
  const yScale = (g: number) =>
    padT + (1 - Math.max(0, Math.min(maxGrowth, g)) / maxGrowth) * plotH;
  const redLineX = xScale(10);

  const positionedBubbles = useMemo<PositionedBubble[]>(() => {
    const raw = thesis.theses.map((p) => {
      const cx = xScale(p.revenueSharePct);
      const cy = yScale(p.expectedGrowthPct);
      const r = Math.max(
        10,
        Math.min(22, 8 + Math.sqrt(Math.max(1, p.growthContributionPct)) * 3.4),
      );
      return {
        pillar: p,
        cx,
        cy,
        r,
        labelX: cx,
        labelY: Math.max(padT + 8, cy - r - 6),
        displaced: false,
      };
    });

    const placed: Array<{ x: number; y: number }> = [];
    for (const item of raw) {
      let ly = item.labelY;
      let lx = item.labelX;
      let step = 0;
      const candidates: Array<[number, number]> = [
        [item.cx, Math.max(padT + 8, item.cy - item.r - 6)],
        [item.cx, Math.min(height - padB - 4, item.cy + item.r + 13)],
        [Math.min(width - padR - 42, item.cx + item.r + 36), item.cy + 3],
        [Math.max(padL + 42, item.cx - item.r - 36), item.cy + 3],
      ];
      while (step < candidates.length) {
        const [candX, candY] = candidates[step];
        const collides = placed.some(
          (prev) => Math.abs(prev.x - candX) < 86 && Math.abs(prev.y - candY) < 15,
        );
        if (!collides) {
          lx = candX;
          ly = candY;
          break;
        }
        step += 1;
      }
      if (step > 0) {
        item.displaced = true;
      }
      item.labelX = Math.max(padL + 36, Math.min(width - padR - 36, lx));
      item.labelY = Math.max(padT + 8, Math.min(height - padB - 4, ly));
      placed.push({ x: item.labelX, y: item.labelY });
    }

    return raw.sort((a, b) => {
      if (a.pillar.id === activePillarId) return 1;
      if (b.pillar.id === activePillarId) return -1;
      return b.r - a.r;
    });
  }, [thesis.theses, activePillarId, maxGrowth, plotH, plotW]);

  return (
    <section
      id="section-valuation"
      className="scroll-mt-6 grid grid-cols-1 xl:grid-cols-2 gap-6 items-start"
    >
      {/* Stage 0 Implied Bar */}
      <div
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <div className="px-6 py-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 0 逆向预期标尺 (Implied Bar · Reverse-DCF)
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              同一套 Reverse-DCF 模型的两个单变量敏感度测试：反算当前股价已计价的增长与利润率。
            </p>
          </div>
          {imp && (
            <span className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400 shrink-0">
              ${imp.priceUsd.toFixed(2)} · EV {formatUsdBillions(imp.evUsdB)} ·{" "}
              {imp.asOfQuoteTime.slice(0, 10)}
            </span>
          )}
        </div>

        {imp && verdictMeta ? (
          <>
            {/* Flat Valuation Verdict Strip */}
            <div className={cn("px-6 py-3.5 space-y-1", verdictMeta.stripClass)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2">
                  <span
                    className={cn(
                      "inline-block size-2 rounded-full shrink-0",
                      verdictMeta.dotClass,
                    )}
                  />
                  <span className="text-xs font-semibold">{verdictMeta.label}</span>
                </div>
                <span className="font-mono tabular-nums text-xs font-semibold">
                  {verdictMeta.headlineMetric}
                </span>
              </div>
              <p className="text-[11px] opacity-90">{verdictMeta.detailLine}</p>
            </div>

            {/* Bullet Gauges */}
            <div className="px-6 py-5 space-y-5">
              <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
                <span>← 市场定价偏保守（潜在低估）</span>
                <span>市场定价偏苛刻（偏高估） →</span>
              </div>

              <BulletGauge
                label="5Y 隐含营收 CAGR"
                helper="假定利润率不变，支撑现价所需的未来 5 年复合增速"
                implied={imp.implied5yRevCagrPct}
                historical={imp.historicalRevYoyPct}
                band={imp.firstPrinciplesCagrBand}
                floorAtZero
              />

              <BulletGauge
                label="稳态营业利润率 (OPM)"
                helper="假定增速按基准，支撑现价所需的稳态利润率"
                implied={imp.impliedSteadyOpmPct}
                historical={imp.historicalOpmPct}
                band={imp.firstPrinciplesOpmBand}
              />

              <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block size-2.5 rounded-full bg-amber-500" />
                  当前股价隐含门槛
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block size-2.5 rounded-full bg-slate-600 dark:bg-slate-200" />
                  最新实际值
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block w-4 h-2.5 rounded-full bg-cyan-500/40 border border-cyan-500" />
                  Stage 1 原子测算区间
                </span>
              </div>
            </div>

            {/* Flat Verdict Summary Footer */}
            <div className="px-6 py-3.5 bg-slate-50/50 dark:bg-slate-900/30 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800 dark:text-slate-100">门槛结论</span>
                {imp.verdictSummary.length > 90 && (
                  <button
                    type="button"
                    onClick={() => setVerdictExpanded((prev) => !prev)}
                    className="text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline font-medium cursor-pointer"
                  >
                    {verdictExpanded ? "收起详情" : "展开模型详情"}
                  </button>
                )}
              </div>
              <p
                className={cn(
                  "leading-relaxed",
                  !verdictExpanded && imp.verdictSummary.length > 90 && "line-clamp-2",
                )}
              >
                {imp.verdictSummary}
              </p>
            </div>
          </>
        ) : (
          <div className="px-6 py-12 text-xs text-slate-500 text-center">
            当前为 v2 历史主线，尚未绑定 Stage 0 Reverse-DCF 隐含预期门槛。
          </div>
        )}
      </div>

      {/* Growth Contribution Bubble Matrix */}
      <div
        className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <div className="px-6 py-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              增长能级与防忽悠红线气泡图
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              X 轴按平方根展开营收占比（10% 左侧严禁 S 级），气泡面积代表对总营收的增量拉动。
            </p>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-rose-600 dark:text-rose-400 shrink-0">
            占比 &lt;10% 严禁 S 级
          </span>
        </div>

        <div className="px-6 py-4">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-52 rounded-xl border bg-slate-50/40 dark:bg-slate-950/30"
            style={{ borderColor: "var(--shell-border)" }}
          >
            {[0, 10, 25, 50, 100].map((pct) => (
              <g key={pct}>
                <line
                  x1={xScale(pct)}
                  y1={padT}
                  x2={xScale(pct)}
                  y2={height - padB}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeWidth={1}
                />
                <text
                  x={xScale(pct)}
                  y={height - 12}
                  textAnchor="middle"
                  className="fill-slate-400 text-[9px] font-mono tabular-nums"
                >
                  {pct}%
                </text>
              </g>
            ))}
            {yTicks.map((g) => (
              <g key={g}>
                <line
                  x1={padL}
                  y1={yScale(g)}
                  x2={width - padR}
                  y2={yScale(g)}
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeWidth={1}
                />
                <text
                  x={padL - 6}
                  y={yScale(g) + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[9px] font-mono tabular-nums"
                >
                  +{g}%
                </text>
              </g>
            ))}

            <line
              x1={redLineX}
              y1={padT}
              x2={redLineX}
              y2={height - padB}
              stroke="#f43f5e"
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />
            <text x={redLineX + 4} y={padT + 9} className="fill-rose-500 text-[9px] font-semibold">
              10% 禁S红线
            </text>

            <text
              x={width / 2}
              y={height - 2}
              textAnchor="middle"
              className="fill-slate-400 text-[9px]"
            >
              业务营收占比 (Revenue Share % · 平方根展开)
            </text>

            {positionedBubbles.map(({ pillar: p, cx, cy, r, labelX, labelY, displaced }) => {
              const isSel = activePillarId === p.id;
              return (
                <g
                  key={p.id}
                  onMouseEnter={() => setHoveredPillarId(p.id)}
                  onMouseLeave={() => setHoveredPillarId(null)}
                  onClick={() => setSelectedPillarId(p.id)}
                  className="cursor-pointer"
                >
                  {displaced && (
                    <line
                      x1={cx}
                      y1={cy}
                      x2={labelX}
                      y2={labelY}
                      stroke={tierFill(p.tier)}
                      strokeWidth={1}
                      strokeOpacity={0.5}
                      strokeDasharray="2 2"
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={tierFill(p.tier)}
                    fillOpacity={isSel ? 0.9 : 0.45}
                    stroke={isSel ? "#06b6d4" : tierFill(p.tier)}
                    strokeWidth={isSel ? 2.5 : 1.5}
                  />
                  <text
                    x={cx}
                    y={cy + 3.5}
                    textAnchor="middle"
                    className="fill-white font-mono text-[10px] font-bold pointer-events-none"
                  >
                    {p.tier}
                  </text>
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor="middle"
                    className={cn(
                      "text-[9px] pointer-events-none",
                      isSel
                        ? "fill-cyan-600 dark:fill-cyan-300 font-semibold"
                        : "fill-slate-700 dark:fill-slate-200 font-medium",
                    )}
                  >
                    {p.name.slice(0, 12)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Flat Pillar List (No Box-in-Box) */}
        <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
          {thesis.theses.map((p) => {
            const isActive = activePillarId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onMouseEnter={() => setHoveredPillarId(p.id)}
                onMouseLeave={() => setHoveredPillarId(null)}
                onClick={() => setSelectedPillarId(p.id)}
                className={cn(
                  "w-full text-left px-6 py-3 text-xs transition-colors space-y-1.5 cursor-pointer",
                  isActive
                    ? "bg-cyan-50/50 dark:bg-cyan-950/25 border-l-2 border-l-cyan-500"
                    : "hover:bg-slate-50/70 dark:hover:bg-slate-900/40",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="inline-block size-2 rounded-full shrink-0"
                      style={{ backgroundColor: tierFill(p.tier) }}
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {p.name}
                    </span>
                    <Badge
                      variant={
                        p.tier === "S" ? "default" : p.tier === "A" ? "success" : "secondary"
                      }
                      className="font-mono tabular-nums text-[11px] px-1.5 py-0"
                    >
                      {p.tier}级
                    </Badge>
                    <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 truncate">
                      {p.thesisKey}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                    <span>占比 {p.revenueSharePct.toFixed(1)}%</span>
                    <span className="text-slate-300 dark:text-slate-600">·</span>
                    <span>
                      增速 {p.expectedGrowthPct >= 0 ? "+" : ""}
                      {p.expectedGrowthPct.toFixed(1)}%
                    </span>
                    <span className="text-slate-300 dark:text-slate-600">·</span>
                    <span
                      className={cn(
                        "font-semibold",
                        p.growthContributionPct >= 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      贡献 {p.growthContributionPct >= 0 ? "+" : ""}
                      {p.growthContributionPct.toFixed(1)}%
                    </span>
                  </div>
                </div>
                {isActive && (
                  <>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      {p.coreHypothesis}
                    </p>
                    <p className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
                      演进路线: {p.tierHistoryPath}
                    </p>
                  </>
                )}
              </button>
            );
          })}
        </div>

        {thesis.nonThesisContext.length > 0 && (
          <div className="px-6 py-3 bg-slate-50/50 dark:bg-slate-900/30 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            <span className="font-medium text-slate-600 dark:text-slate-300">已剥离边缘注脚：</span>
            {thesis.nonThesisContext.join(" · ")}
          </div>
        )}
      </div>
    </section>
  );
}
