import { Link } from "react-router";
import {
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  type ColumnDef,
} from "@tanstack/react-table";
import { Badge } from "~/components/ui/badge";
import { cn } from "~/lib/utils";
import type { ScreenerRowData } from "~/utils/screener.server";

export type ScreenerLens = "all" | "momentum" | "fundamentals";

export interface ScreenerColumnMeta {
  align?: "left" | "right";
  sticky?: "star" | "symbol";
  groupDivider?: boolean;
  title?: string;
}

export const screenerTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    text: sortFn_text,
  },
  columnMeta: {} as ScreenerColumnMeta,
});

export type ScreenerColumnDef = ColumnDef<typeof screenerTableFeatures, ScreenerRowData>;

export function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  return `$${value.toFixed(0)}`;
}

export function PctCell({ value, title }: { value: number | null; title?: string }) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <span title={title} className="font-mono tabular-nums text-xs text-slate-400">
        —
      </span>
    );
  }
  const cls =
    value > 0
      ? "text-emerald-600 dark:text-emerald-400"
      : value < 0
        ? "text-rose-600 dark:text-rose-400"
        : "text-slate-500";
  return (
    <span title={title} className={`font-mono tabular-nums text-xs ${cls}`}>
      {value > 0 ? "+" : ""}
      {value.toFixed(2)}%
    </span>
  );
}

export function NumCell({
  value,
  decimals = 1,
  prefix = "",
  suffix = "",
  title,
}: {
  value: number | null;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  title?: string;
}) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <span title={title} className="font-mono tabular-nums text-xs text-slate-400">
        —
      </span>
    );
  }
  return (
    <span
      title={title}
      className="font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200"
    >
      {prefix}
      {value.toFixed(decimals)}
      {suffix}
    </span>
  );
}

export function isAnnualYoyBasis(yoyBasis: string | null, ratiosBasis: string | null): boolean {
  if (yoyBasis) {
    return !/Q[1-4]/i.test(yoyBasis);
  }
  return ratiosBasis === "FY_ANNUAL_FALLBACK";
}

export function isRowAnnualBasis(item: ScreenerRowData): boolean {
  if (item.ratiosBasis === "FY_ANNUAL_FALLBACK" || item.valuationBasis === "FY_ANNUAL_FALLBACK") {
    return true;
  }
  if (item.peTtm === null && item.peFy !== null) return true;
  if (item.psTtm === null && item.psFy !== null) return true;
  if (item.fcfYieldPct === null && item.fcfYieldFyPct !== null) return true;
  if (item.yoyBasis && !/Q[1-4]/i.test(item.yoyBasis)) return true;
  return false;
}

export function buildScreenerColumns({
  lens,
  activeGroup,
  isStarredTab,
  busy,
  starredSet,
  onToggleStarred,
  onRemoveFromGroup,
}: {
  lens: ScreenerLens;
  activeGroup: string;
  isStarredTab: boolean;
  busy: boolean;
  starredSet: Set<string>;
  onToggleStarred: (symbol: string) => void;
  onRemoveFromGroup?: (symbol: string) => void;
}): ScreenerColumnDef[] {
  const showMomentum = lens === "all" || lens === "momentum";
  const showFundamentals = lens === "all" || lens === "fundamentals";

  const identityCols: ScreenerColumnDef[] = [
    {
      id: "star",
      header: "",
      enableSorting: false,
      meta: { align: "left", sticky: "star" } satisfies ScreenerColumnMeta,
      cell: ({ row }) => {
        const sym = row.original.symbol;
        const isStarred = starredSet.has(sym.toUpperCase());
        return (
          <button
            type="button"
            disabled={busy}
            onClick={() => onToggleStarred(sym)}
            aria-label={isStarred ? `取消星标 ${sym}` : `添加星标 ${sym}`}
            title={isStarred ? "移出 ★ Starred" : "加入 ★ Starred（自动参与定时财报追踪）"}
            className={cn(
              "text-base leading-none cursor-pointer transition-colors",
              isStarred
                ? "text-amber-400 hover:text-amber-300"
                : "text-slate-300 hover:text-amber-400 dark:text-slate-600",
            )}
          >
            {isStarred ? "★" : "☆"}
          </button>
        );
      },
    },
    {
      accessorKey: "symbol",
      header: "标的",
      meta: { align: "left", sticky: "symbol" } satisfies ScreenerColumnMeta,
      cell: ({ row }) => {
        const sym = row.original.symbol;
        return (
          <div className="flex items-center gap-1.5">
            <Link
              to={`/graph?symbol=${encodeURIComponent(sym)}`}
              state={{
                from: `/screener?group=${encodeURIComponent(activeGroup)}`,
                fromLabel: "Screener",
              }}
              className="font-mono text-xs font-semibold text-cyan-700 hover:underline dark:text-cyan-300"
            >
              {sym}
            </Link>
            {row.original.hasThesisReport && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                Thesis
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      id: "price",
      accessorFn: (row) => row.price ?? undefined,
      sortUndefined: "last",
      header: "现价",
      meta: { align: "right" } satisfies ScreenerColumnMeta,
      cell: ({ row }) => (
        <NumCell
          value={row.original.price}
          decimals={2}
          prefix="$"
          title={row.original.priceDate ? `行情日期 ${row.original.priceDate}` : undefined}
        />
      ),
    },
  ];

  const momentumCols: ScreenerColumnDef[] = showMomentum
    ? [
        {
          id: "chg1dPct",
          accessorFn: (row) => row.chg1dPct ?? undefined,
          sortUndefined: "last",
          header: "1D",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => <PctCell value={row.original.chg1dPct} />,
        },
        {
          id: "chg1mPct",
          accessorFn: (row) => row.chg1mPct ?? undefined,
          sortUndefined: "last",
          header: "1M",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => <PctCell value={row.original.chg1mPct} />,
        },
        {
          id: "chgYtdPct",
          accessorFn: (row) => row.chgYtdPct ?? undefined,
          sortUndefined: "last",
          header: "YTD",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => <PctCell value={row.original.chgYtdPct} />,
        },
        {
          id: "rsi14",
          accessorFn: (row) => row.rsi14 ?? undefined,
          sortUndefined: "last",
          header: "RSI14",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => <NumCell value={row.original.rsi14} decimals={1} />,
        },
        {
          id: "drawdownPct",
          accessorFn: (row) => row.drawdownPct ?? undefined,
          sortUndefined: "last",
          header: "回撤",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => <PctCell value={row.original.drawdownPct} />,
        },
        {
          id: "drawdown3yPctile",
          accessorFn: (row) => row.drawdown3yPctile ?? undefined,
          sortUndefined: "last",
          header: "回撤3Y分位",
          meta: {
            align: "right",
            title:
              "当前回撤深度在近 3 年（750 交易日）中的历史分位：数值越高表示回撤越深（100% = 近 3 年最深回撤，接近 0% = 接近新高）",
          } satisfies ScreenerColumnMeta,
          cell: ({ row }) => (
            <NumCell value={row.original.drawdown3yPctile} decimals={0} suffix="%" />
          ),
        },
      ]
    : [];

  const fundamentalCols: ScreenerColumnDef[] = showFundamentals
    ? [
        {
          id: "marketCapUsd",
          accessorFn: (row) => row.marketCapUsd ?? undefined,
          sortUndefined: "last",
          header: "市值",
          meta: {
            align: "right",
            groupDivider: lens === "all",
            title: "OMDO BYOK 市值快照",
          } satisfies ScreenerColumnMeta,
          cell: ({ row }) => (
            <span className="font-mono tabular-nums text-xs text-slate-700 dark:text-slate-200">
              {formatCompactUsd(row.original.marketCapUsd)}
            </span>
          ),
        },
        {
          id: "revenueYoyPct",
          accessorFn: (row) => row.revenueYoyPct ?? undefined,
          sortUndefined: "last",
          header: "营收YoY",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy =
              isAnnualYoyBasis(item.yoyBasis, item.ratiosBasis) && item.revenueYoyPct !== null;
            const tooltip =
              [item.yoyBasis, isFy ? "20-F 年报同比口径 (FY_ANNUAL_FALLBACK)" : null]
                .filter(Boolean)
                .join(" · ") || undefined;
            return <PctCell value={item.revenueYoyPct} title={tooltip} />;
          },
        },
        {
          id: "epsYoyPct",
          accessorFn: (row) => row.epsYoyPct ?? row.netIncomeYoyPct ?? undefined,
          sortUndefined: "last",
          header: "EPS YoY",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy = isAnnualYoyBasis(item.yoyBasis, item.ratiosBasis);
            if (item.epsYoyPct !== null) {
              const tooltip =
                [
                  item.yoyBasis,
                  item.epsYoyBasis,
                  isFy ? "20-F 年报同比口径 (FY_ANNUAL_FALLBACK)" : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined;
              return <PctCell value={item.epsYoyPct} title={tooltip} />;
            }
            if (item.netIncomeYoyPct !== null) {
              const niTooltip = isFy
                ? "20-F 年报净利润 YoY（EPS YoY 未返回）"
                : "拆股或股本口径保护屏蔽 EPS YoY，显示净利润 YoY";
              const fullTooltip =
                [item.yoyBasis, niTooltip].filter(Boolean).join(" · ") || niTooltip;
              return (
                <span title={fullTooltip} className="inline-flex items-baseline justify-end">
                  <PctCell value={item.netIncomeYoyPct} />
                  <span className="ml-1 text-[10px] text-slate-400">NI</span>
                </span>
              );
            }
            return <PctCell value={null} />;
          },
        },
        {
          id: "grossMarginPct",
          accessorFn: (row) => row.grossMarginPct ?? undefined,
          sortUndefined: "last",
          header: "毛利率",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy = item.ratiosBasis === "FY_ANNUAL_FALLBACK" && item.grossMarginPct !== null;
            return (
              <NumCell
                value={item.grossMarginPct}
                decimals={1}
                suffix="%"
                title={isFy ? "20-F 年报口径 (FY_ANNUAL_FALLBACK)" : undefined}
              />
            );
          },
        },
        {
          id: "operatingMarginPct",
          accessorFn: (row) => row.operatingMarginPct ?? undefined,
          sortUndefined: "last",
          header: "营业利润率",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy =
              item.ratiosBasis === "FY_ANNUAL_FALLBACK" && item.operatingMarginPct !== null;
            return (
              <NumCell
                value={item.operatingMarginPct}
                decimals={1}
                suffix="%"
                title={isFy ? "20-F 年报口径 (FY_ANNUAL_FALLBACK)" : undefined}
              />
            );
          },
        },
        {
          id: "peTtm",
          accessorFn: (row) => row.peTtm ?? row.peFy ?? undefined,
          sortUndefined: "last",
          header: "P/E",
          meta: {
            align: "right",
            groupDivider: lens === "all",
          } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy = item.peTtm === null && item.peFy !== null;
            return (
              <NumCell
                value={item.peTtm ?? item.peFy}
                decimals={1}
                suffix="x"
                title={isFy ? "20-F 年报估值口径 (FY_ANNUAL_FALLBACK)" : undefined}
              />
            );
          },
        },
        {
          id: "psTtm",
          accessorFn: (row) => row.psTtm ?? row.psFy ?? undefined,
          sortUndefined: "last",
          header: "P/S",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy = item.psTtm === null && item.psFy !== null;
            return (
              <NumCell
                value={item.psTtm ?? item.psFy}
                decimals={1}
                suffix="x"
                title={isFy ? "20-F 年报估值口径 (FY_ANNUAL_FALLBACK)" : undefined}
              />
            );
          },
        },
        {
          id: "fcfYieldPct",
          accessorFn: (row) => row.fcfYieldPct ?? row.fcfYieldFyPct ?? undefined,
          sortUndefined: "last",
          header: "FCF Yield",
          meta: { align: "right" } satisfies ScreenerColumnMeta,
          cell: ({ row }) => {
            const item = row.original;
            const isFy = item.fcfYieldPct === null && item.fcfYieldFyPct !== null;
            return (
              <PctCell
                value={item.fcfYieldPct ?? item.fcfYieldFyPct}
                title={isFy ? "20-F 年报估值口径 (FY_ANNUAL_FALLBACK)" : undefined}
              />
            );
          },
        },
      ]
    : [];

  const trailingCols: ScreenerColumnDef[] = [
    {
      id: "earningsStatus",
      header: "财期与覆盖",
      enableSorting: false,
      meta: {
        align: "left",
        groupDivider: lens === "all",
      } satisfies ScreenerColumnMeta,
      cell: ({ row }) => {
        const item = row.original;
        const period = item.earningsReportPeriod || item.latestFiscalPeriod;
        const annualFallback = isRowAnnualBasis(item);
        const annualTitle = annualFallback
          ? "含 20-F 年报回退口径 (FY_ANNUAL_FALLBACK)"
          : undefined;

        if (item.hasEarningsReport) {
          return (
            <div className="inline-flex items-center gap-1.5">
              <Link
                to={`/graph?symbol=${encodeURIComponent(item.symbol)}`}
                state={{
                  from: `/screener?group=${encodeURIComponent(activeGroup)}`,
                  fromLabel: "Screener",
                }}
                className="inline-flex items-center gap-1.5 font-mono tabular-nums text-xs text-emerald-700 hover:underline dark:text-emerald-300"
              >
                <span className="size-1.5 rounded-full bg-emerald-500 shrink-0" />
                <span>{period || "已覆盖"}</span>
              </Link>
              {annualFallback && (
                <span title={annualTitle} className="font-mono text-[11px] text-slate-400">
                  · 20-F
                </span>
              )}
            </div>
          );
        }
        return (
          <span
            title={annualTitle}
            className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400"
          >
            {item.latestFiscalPeriod || "待分析"}
            {annualFallback ? " · 20-F" : ""}
          </span>
        );
      },
    },
    ...(!isStarredTab && onRemoveFromGroup
      ? [
          {
            id: "actions",
            header: "",
            enableSorting: false,
            meta: { align: "right" } satisfies ScreenerColumnMeta,
            cell: ({ row }) => (
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemoveFromGroup(row.original.symbol)}
                aria-label={`从当前分组移除 ${row.original.symbol}`}
                title="从当前分组移除"
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus:opacity-100 transition-opacity text-xs text-slate-400 hover:text-rose-600 dark:hover:text-rose-300 cursor-pointer px-1"
              >
                移除
              </button>
            ),
          } satisfies ScreenerColumnDef,
        ]
      : []),
  ];

  return [...identityCols, ...momentumCols, ...fundamentalCols, ...trailingCols];
}
