import fs from "node:fs/promises";
import path from "path";
import { getDataDir } from "./paths.server";
import { getReportsOverview, type ReportMeta } from "./reports.server";

export interface ScreenerRowData {
  symbol: string;
  price: number | null;
  priceDate: string | null;
  chg1dPct: number | null;
  chg1mPct: number | null;
  chgYtdPct: number | null;
  rsi14: number | null;
  drawdownPct: number | null;
  drawdown3yPctile: number | null;
  marketCapUsd: number | null;
  valuationBasis: string | null;
  ratiosBasis: string | null;
  peTtm: number | null;
  psTtm: number | null;
  pFcfTtm: number | null;
  fcfYieldPct: number | null;
  peFy: number | null;
  psFy: number | null;
  pFcfFy: number | null;
  fcfYieldFyPct: number | null;
  grossMarginPct: number | null;
  operatingMarginPct: number | null;
  revenueYoyPct: number | null;
  epsYoyPct: number | null;
  netIncomeYoyPct: number | null;
  yoyBasis: string | null;
  epsYoyBasis: string | null;
  ttmComplete4q: boolean | null;
  latestFiscalPeriod: string | null;
  latestPeriodEnd: string | null;
  priceStatus: string | null;
  omdoStatus: string | null;
  earningsReportPeriod: string | null;
  earningsReportDate: string | null;
  hasEarningsReport: boolean;
  hasThesisReport: boolean;
}

export interface ScreenerLoadResult {
  snapshotStatus: "ok" | "missing" | "corrupt";
  latestPriceDate: string | null;
  generatedAt: string | null;
  priceError: string | null;
  omdoError: string | null;
  reportsError: string | null;
  rows: ScreenerRowData[];
}

function asFiniteNumber(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function asNullableString(val: unknown): string | null {
  return typeof val === "string" && val.trim() ? val : null;
}

function parseSnapshotFile(raw: unknown): {
  latestPriceDate: string | null;
  generatedAt: string | null;
  priceError: string | null;
  omdoError: string | null;
  items: Record<string, Record<string, unknown>>;
} | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!obj.items || typeof obj.items !== "object" || Array.isArray(obj.items)) return null;
  const validatedItems: Record<string, Record<string, unknown>> = {};
  for (const [key, val] of Object.entries(obj.items as Record<string, unknown>)) {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      validatedItems[key.toUpperCase()] = val as Record<string, unknown>;
    }
  }
  return {
    latestPriceDate: asNullableString(obj.latest_price_date),
    generatedAt: asNullableString(obj.generated_at),
    priceError: asNullableString(obj.price_error),
    omdoError: asNullableString(obj.omdo_error),
    items: validatedItems,
  };
}

export async function loadScreenerRows(symbols: string[]): Promise<ScreenerLoadResult> {
  const snapshotPath = path.join(getDataDir(), "screener", "snapshot.json");
  let snapshotStatus: "ok" | "missing" | "corrupt" = "missing";
  let parsed: ReturnType<typeof parseSnapshotFile> = null;

  try {
    const rawText = await fs.readFile(snapshotPath, "utf-8");
    const raw: unknown = JSON.parse(rawText);
    parsed = parseSnapshotFile(raw);
    snapshotStatus = parsed ? "ok" : "corrupt";
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      snapshotStatus = "missing";
    } else {
      snapshotStatus = "corrupt";
    }
  }

  let reportsError: string | null = null;
  let overview = {
    analyst: [] as ReportMeta[],
    thesis: [] as ReportMeta[],
    earnings: [] as ReportMeta[],
    availableSymbols: [] as string[],
    excludedEarningsReports: 0,
  };
  try {
    overview = await getReportsOverview();
  } catch (err) {
    reportsError = err instanceof Error ? err.message : "读取本地研究报告目录失败";
  }

  const latestEarningsBySymbol = new Map<string, ReportMeta>();
  for (const rep of overview.earnings) {
    const sym = rep.symbol?.toUpperCase();
    if (!sym || latestEarningsBySymbol.has(sym)) continue;
    latestEarningsBySymbol.set(sym, rep);
  }
  const thesisSymbols = new Set(
    overview.thesis.map((rep) => rep.symbol?.toUpperCase()).filter(Boolean),
  );

  const rows: ScreenerRowData[] = symbols.map((sym) => {
    const upper = sym.toUpperCase();
    const rawItem = parsed?.items[upper] ?? {};
    const earningsRep = latestEarningsBySymbol.get(upper) ?? null;
    return {
      symbol: upper,
      price: asFiniteNumber(rawItem.price),
      priceDate: asNullableString(rawItem.price_date),
      chg1dPct: asFiniteNumber(rawItem.chg_1d_pct),
      chg1mPct: asFiniteNumber(rawItem.chg_1m_pct),
      chgYtdPct: asFiniteNumber(rawItem.chg_ytd_pct),
      rsi14: asFiniteNumber(rawItem.rsi_14),
      drawdownPct: asFiniteNumber(rawItem.drawdown_pct),
      drawdown3yPctile: asFiniteNumber(rawItem.drawdown_3y_pctile),
      marketCapUsd: asFiniteNumber(rawItem.market_cap_usd),
      valuationBasis: asNullableString(rawItem.valuation_basis),
      ratiosBasis: asNullableString(rawItem.ratios_basis),
      peTtm: asFiniteNumber(rawItem.pe_ttm),
      psTtm: asFiniteNumber(rawItem.ps_ttm),
      pFcfTtm: asFiniteNumber(rawItem.p_fcf_ttm),
      fcfYieldPct: asFiniteNumber(rawItem.fcf_yield_pct),
      peFy: asFiniteNumber(rawItem.pe_fy),
      psFy: asFiniteNumber(rawItem.ps_fy),
      pFcfFy: asFiniteNumber(rawItem.p_fcf_fy),
      fcfYieldFyPct: asFiniteNumber(rawItem.fcf_yield_fy_pct),
      grossMarginPct: asFiniteNumber(rawItem.gross_margin_pct),
      operatingMarginPct: asFiniteNumber(rawItem.operating_margin_pct),
      revenueYoyPct: asFiniteNumber(rawItem.revenue_yoy_pct),
      epsYoyPct: asFiniteNumber(rawItem.eps_yoy_pct),
      netIncomeYoyPct: asFiniteNumber(rawItem.net_income_yoy_pct),
      yoyBasis: asNullableString(rawItem.yoy_basis),
      epsYoyBasis: asNullableString(rawItem.eps_yoy_basis),
      ttmComplete4q: typeof rawItem.ttm_complete_4q === "boolean" ? rawItem.ttm_complete_4q : null,
      latestFiscalPeriod: asNullableString(rawItem.latest_fiscal_period),
      latestPeriodEnd: asNullableString(rawItem.latest_period_end),
      priceStatus: asNullableString(rawItem.price_status),
      omdoStatus: asNullableString(rawItem.omdo_status),
      earningsReportPeriod: earningsRep?.period ?? null,
      earningsReportDate: earningsRep?.date ?? null,
      hasEarningsReport: Boolean(earningsRep),
      hasThesisReport: thesisSymbols.has(upper),
    };
  });

  return {
    snapshotStatus,
    latestPriceDate: parsed?.latestPriceDate ?? null,
    generatedAt: parsed?.generatedAt ?? null,
    priceError: parsed?.priceError ?? null,
    omdoError: parsed?.omdoError ?? null,
    reportsError,
    rows,
  };
}
