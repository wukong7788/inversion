import { cn } from "~/lib/utils";

export interface OptionCardMetric {
  label: string;
  value: string;
  tone?: "profit" | "loss" | "neutral";
}

export interface OptionCardData {
  badge?: string;
  grade?: "S" | "A" | "B" | "C" | "CANDIDATE" | "WATCH" | "BLOCKED" | string;
  symbol: string;
  strategy?: string;
  expiry?: string;
  dte?: string;
  legs: string;
  spotPrice?: string;
  pricingLabel?: string;
  pricingValue?: string;
  breakevenLabel?: string;
  breakeven?: string;
  maxLossLabel?: string;
  maxLoss?: string;
  maxProfitLabel?: string;
  maxProfit?: string;
  quantity?: number | string;
  metrics?: OptionCardMetric[];
  tags?: string[];
  note?: string;
}

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((entry) => asTrimmedString(entry))
    .filter((entry): entry is string => Boolean(entry));
  return items.length > 0 ? items : undefined;
}

function parseSingleOptionCard(raw: unknown): OptionCardData | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const symbol = asTrimmedString(obj.symbol)?.toUpperCase();
  const legs = asTrimmedString(obj.legs) ?? asTrimmedString(obj.structure);
  if (!symbol || !legs) {
    return null;
  }

  let metrics: OptionCardMetric[] | undefined;
  if (Array.isArray(obj.metrics)) {
    const parsedMetrics: OptionCardMetric[] = [];
    for (const item of obj.metrics) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      const label = asTrimmedString(rec.label);
      const value = asTrimmedString(rec.value);
      if (!label || !value) continue;
      const rawTone = asTrimmedString(rec.tone);
      const tone =
        rawTone === "profit" || rawTone === "loss" || rawTone === "neutral" ? rawTone : undefined;
      parsedMetrics.push({ label, value, tone });
    }
    if (parsedMetrics.length > 0) {
      metrics = parsedMetrics.slice(0, 6);
    }
  }

  const quantity =
    typeof obj.quantity === "number" && Number.isFinite(obj.quantity)
      ? obj.quantity
      : asTrimmedString(obj.quantity);

  return {
    badge: asTrimmedString(obj.badge),
    grade: asTrimmedString(obj.grade)?.toUpperCase(),
    symbol,
    strategy: asTrimmedString(obj.strategy),
    expiry: asTrimmedString(obj.expiry),
    dte: asTrimmedString(obj.dte),
    legs,
    spotPrice: asTrimmedString(obj.spotPrice) ?? asTrimmedString(obj.spot),
    pricingLabel: asTrimmedString(obj.pricingLabel),
    pricingValue: asTrimmedString(obj.pricingValue),
    breakevenLabel: asTrimmedString(obj.breakevenLabel),
    breakeven: asTrimmedString(obj.breakeven),
    maxLossLabel: asTrimmedString(obj.maxLossLabel),
    maxLoss: asTrimmedString(obj.maxLoss),
    maxProfitLabel: asTrimmedString(obj.maxProfitLabel),
    maxProfit: asTrimmedString(obj.maxProfit),
    quantity,
    metrics,
    tags: asStringArray(obj.tags)?.slice(0, 6),
    note: asTrimmedString(obj.note),
  };
}

/**
 * Safely parses a fenced `option-card` / `option-cards` JSON payload into validated card objects.
 */
export function parseOptionCardPayload(rawCode: string): OptionCardData[] | null {
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (Array.isArray(parsed)) {
    const cards = parsed
      .map((item) => parseSingleOptionCard(item))
      .filter((item): item is OptionCardData => item !== null);
    return cards.length > 0 ? cards : null;
  }

  if (typeof parsed === "object" && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.cards)) {
      const cards = obj.cards
        .map((item) => parseSingleOptionCard(item))
        .filter((item): item is OptionCardData => item !== null);
      return cards.length > 0 ? cards : null;
    }
  }

  const single = parseSingleOptionCard(parsed);
  return single ? [single] : null;
}

function resolveBadgeStyle(grade?: string): string {
  const normalized = grade?.toUpperCase() ?? "";
  if (normalized === "S") {
    return "bg-amber-500/15 text-amber-800 border-amber-500/40 font-semibold dark:bg-amber-400/20 dark:text-amber-200 dark:border-amber-400/45";
  }
  if (normalized === "A" || normalized === "CANDIDATE") {
    return "bg-emerald-500/12 text-emerald-700 border-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30";
  }
  if (normalized === "B" || normalized === "WATCH") {
    return "bg-amber-500/12 text-amber-700 border-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30";
  }
  if (normalized === "C" || normalized === "BLOCKED") {
    return "bg-rose-500/12 text-rose-700 border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30";
  }
  return "bg-cyan-500/10 text-cyan-700 border-cyan-500/20 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30";
}

function buildMetrics(data: OptionCardData): OptionCardMetric[] {
  if (data.metrics && data.metrics.length > 0) {
    return data.metrics;
  }
  const rawQuantity = data.quantity != null ? String(data.quantity).trim() : "";
  const qtySuffix = rawQuantity
    ? ` (${rawQuantity.endsWith("组") ? rawQuantity : `${rawQuantity} 组`})`
    : "";
  const list: OptionCardMetric[] = [];
  if (data.pricingValue) {
    list.push({
      label: data.pricingLabel || "参考组合价格",
      value: data.pricingValue,
      tone: "neutral",
    });
  }
  if (data.breakeven) {
    list.push({
      label: data.breakevenLabel || "到期盈亏平衡",
      value: data.breakeven,
      tone: "neutral",
    });
  }
  if (data.maxLoss) {
    list.push({
      label: data.maxLossLabel || `最大亏损${qtySuffix}`,
      value: data.maxLoss,
      tone: "loss",
    });
  }
  if (data.maxProfit) {
    list.push({
      label: data.maxProfitLabel || `最大盈利${qtySuffix}`,
      value: data.maxProfit,
      tone: "profit",
    });
  }
  return list;
}

function formatExpiryTitle(symbol: string, expiry?: string, strategy?: string): string {
  if (expiry) {
    const cleanExpiry = expiry.replace(/到期$/, "").trim();
    return `${symbol} | ${cleanExpiry} 到期`;
  }
  if (strategy) {
    return `${symbol} | ${strategy}`;
  }
  return symbol;
}

interface OptionStrategyVisualCardProps {
  data: OptionCardData;
  actions?: React.ReactNode;
  footerExtra?: React.ReactNode;
  className?: string;
}

/**
 * Clean, ChatGPT-inspired option strategy card displaying expiry, leg structure,
 * 2x2 KPI metrics, optional tags, and quote/execution notes.
 */
export function OptionStrategyVisualCard({
  data,
  actions,
  footerExtra,
  className,
}: OptionStrategyVisualCardProps) {
  const metrics = buildMetrics(data);
  const normalizedGrade = data.grade?.toUpperCase();
  const gradeLabel =
    normalizedGrade === "S"
      ? "S级最稳首选"
      : data.grade && data.grade.length === 1
        ? `${data.grade}级研究候选`
        : data.grade;
  const badgeText =
    data.badge ||
    (gradeLabel && data.strategy ? `${gradeLabel}：${data.symbol} ${data.strategy}` : undefined);

  return (
    <div className={cn("my-3.5 space-y-2.5", className)} data-testid="option-strategy-visual-card">
      {badgeText ? (
        <div>
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium",
              resolveBadgeStyle(data.grade),
            )}
          >
            {badgeText}
          </span>
        </div>
      ) : null}

      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-5 shadow-xs">
        {/* Header: Symbol | Expiry + DTE / Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <h4 className="text-[17px] font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {formatExpiryTitle(data.symbol, data.expiry, data.strategy)}
            </h4>
            {data.spotPrice ? (
              <span className="rounded-md bg-slate-100 dark:bg-slate-800/80 px-2 py-0.5 text-xs font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                现价 {data.spotPrice}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {data.dte ? (
              <span className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                {data.dte}
              </span>
            ) : null}
            {actions}
          </div>
        </div>

        {/* Legs / Structure */}
        <div className="mt-2 text-[15px] font-semibold text-slate-800 dark:text-slate-100">
          {data.legs}
        </div>

        {/* 2x2 KPI Grid */}
        {metrics.length > 0 ? (
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4">
            {metrics.map((metric, idx) => {
              const isLongValue = metric.value.length > 14;
              return (
                <div key={`${metric.label}-${idx}`} className="min-w-0">
                  <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {metric.label}
                  </div>
                  <div
                    className={cn(
                      "font-bold tracking-tight tabular-nums break-words",
                      isLongValue ? "text-lg sm:text-xl" : "text-xl sm:text-2xl",
                      metric.tone === "profit"
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-slate-900 dark:text-slate-50",
                    )}
                  >
                    {metric.value}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Optional concise metadata tags */}
        {data.tags && data.tags.length > 0 ? (
          <div className="mt-4 flex flex-wrap items-center gap-1.5">
            {data.tags.map((tag, idx) => (
              <span
                key={`${tag}-${idx}`}
                className="rounded-md border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300"
              >
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        {/* Footer note */}
        {data.note ? (
          <p className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 text-xs sm:text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
            {data.note}
          </p>
        ) : null}

        {footerExtra}
      </div>
    </div>
  );
}
