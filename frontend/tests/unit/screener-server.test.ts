import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { loadScreenerRows } from "~/utils/screener.server";
import {
  addSymbolToGroup,
  addWatchlistGroup,
  deleteWatchlistGroup,
  loadWatchlist,
  removeSymbolFromGroup,
  resolveActiveGroup,
  resolveSymbolsForGroup,
  STARRED_GROUP_NAME,
} from "~/utils/watchlist.server";

describe("watchlist.server", () => {
  let tempDataDir: string;
  let origEnv: string | undefined;

  beforeEach(() => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "inversion-watchlist-test-"));
    origEnv = process.env.INVERSION_DATA_DIR;
    process.env.INVERSION_DATA_DIR = tempDataDir;
  });

  afterEach(() => {
    if (origEnv === undefined) {
      delete process.env.INVERSION_DATA_DIR;
    } else {
      process.env.INVERSION_DATA_DIR = origEnv;
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it("supports group and symbol CRUD while rejecting reserved/invalid inputs", () => {
    const initial = loadWatchlist();
    expect(initial.groups.length).toBeGreaterThan(0);

    const dupStarred = addWatchlistGroup(STARRED_GROUP_NAME);
    expect(dupStarred.ok).toBe(false);

    const created = addWatchlistGroup("Nuclear Power");
    expect(created.ok).toBe(true);
    expect(created.watchlist.groups.some((g) => g.name === "Nuclear Power")).toBe(true);

    const added = addSymbolToGroup("Nuclear Power", "ceg");
    expect(added.ok).toBe(true);
    expect(resolveSymbolsForGroup("Nuclear Power", added.watchlist.groups, [])).toEqual(["CEG"]);

    const badTicker = addSymbolToGroup("Nuclear Power", "bad ticker!");
    expect(badTicker.ok).toBe(false);

    const removed = removeSymbolFromGroup("Nuclear Power", "CEG");
    expect(removed.ok).toBe(true);
    expect(resolveSymbolsForGroup("Nuclear Power", removed.watchlist.groups, [])).toEqual([]);

    const deleted = deleteWatchlistGroup("Nuclear Power");
    expect(deleted.ok).toBe(true);
    expect(deleted.watchlist.groups.some((g) => g.name === "Nuclear Power")).toBe(false);
  });

  it("resolves active group defaulting to starred when starred is non-empty", () => {
    const { groups } = loadWatchlist();
    expect(resolveActiveGroup(null, groups, ["NVDA"])).toBe(STARRED_GROUP_NAME);
    expect(resolveActiveGroup(null, groups, [])).toBe(groups[0]?.name);
    expect(resolveActiveGroup("Unknown", groups, ["NVDA"])).toBe(STARRED_GROUP_NAME);
    expect(resolveActiveGroup(groups[1]!.name, groups, ["NVDA"])).toBe(groups[1]!.name);
  });
});

describe("screener.server", () => {
  let tempDataDir: string;
  let origEnv: string | undefined;

  beforeEach(() => {
    tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "inversion-screener-test-"));
    origEnv = process.env.INVERSION_DATA_DIR;
    process.env.INVERSION_DATA_DIR = tempDataDir;
  });

  afterEach(() => {
    if (origEnv === undefined) {
      delete process.env.INVERSION_DATA_DIR;
    } else {
      process.env.INVERSION_DATA_DIR = origEnv;
    }
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it("reports missing and corrupt snapshots explicitly", async () => {
    const missing = await loadScreenerRows(["NVDA"]);
    expect(missing.snapshotStatus).toBe("missing");
    expect(missing.rows[0]?.price).toBeNull();

    const snapPath = path.join(tempDataDir, "screener", "snapshot.json");
    fs.mkdirSync(path.dirname(snapPath), { recursive: true });
    fs.writeFileSync(snapPath, "{not-valid-json", "utf-8");

    const corrupt = await loadScreenerRows(["NVDA"]);
    expect(corrupt.snapshotStatus).toBe("corrupt");
  });

  it("loads valid snapshot metrics and merges local earnings/thesis coverage", async () => {
    const snapPath = path.join(tempDataDir, "screener", "snapshot.json");
    fs.mkdirSync(path.dirname(snapPath), { recursive: true });
    fs.writeFileSync(
      snapPath,
      JSON.stringify({
        latest_price_date: "2026-04-01",
        generated_at: "2026-04-01T16:30:00-04:00",
        price_error: "1/2 symbols failed price fetch: timeout",
        omdo_error: null,
        items: {
          NVDA: {
            price: 135.5,
            price_date: "2026-04-01",
            chg_1d_pct: 2.1,
            chg_1m_pct: 8.4,
            chg_ytd_pct: 18.2,
            rsi_14: 61.3,
            drawdown_pct: -4.2,
            drawdown_3y_pctile: 88.0,
            market_cap_usd: 3300000000000,
            valuation_basis: "TTM",
            ratios_basis: "TTM_AND_LATEST_BS",
            pe_ttm: 44.2,
            ps_ttm: 25.1,
            p_fcf_ttm: 48.0,
            fcf_yield_pct: 2.08,
            pe_fy: 49.0,
            ps_fy: 28.0,
            fcf_yield_fy_pct: 1.9,
            gross_margin_pct: 75.0,
            operating_margin_pct: 62.0,
            revenue_yoy_pct: 94.0,
            eps_yoy_pct: 112.5,
            net_income_yoy_pct: 108.0,
            yoy_basis: "FY2026Q4_VS_FY2025Q4",
            eps_yoy_basis: "DERIVED_Q4_IMPLIED_SHARES",
            ttm_complete_4q: true,
            latest_fiscal_period: "FY2026Q4",
            latest_period_end: "2026-01-25",
            price_status: "OK",
            omdo_status: "OK",
          },
        },
      }),
      "utf-8",
    );

    const nvdaRepDir = path.join(tempDataDir, "earnings", "reports", "NVDA");
    fs.mkdirSync(nvdaRepDir, { recursive: true });
    fs.writeFileSync(
      path.join(nvdaRepDir, "NVDA_2026Q4.md"),
      "# NVDA FY2026Q4\n\n## 正面亮点\n- Data center revenue beat\n\n## 负面风险\n- Export controls\n",
      "utf-8",
    );
    fs.writeFileSync(path.join(nvdaRepDir, "NVDA_THESIS_2026Q4.md"), "# NVDA Thesis\n", "utf-8");

    const loaded = await loadScreenerRows(["NVDA", "AMD"]);
    expect(loaded.snapshotStatus).toBe("ok");
    expect(loaded.latestPriceDate).toBe("2026-04-01");
    expect(loaded.priceError).toBe("1/2 symbols failed price fetch: timeout");

    const nvda = loaded.rows.find((r) => r.symbol === "NVDA");
    expect(nvda?.price).toBe(135.5);
    expect(nvda?.peTtm).toBe(44.2);
    expect(nvda?.valuationBasis).toBe("TTM");
    expect(nvda?.ratiosBasis).toBe("TTM_AND_LATEST_BS");
    expect(nvda?.peFy).toBe(49.0);
    expect(nvda?.psFy).toBe(28.0);
    expect(nvda?.fcfYieldFyPct).toBe(1.9);
    expect(nvda?.epsYoyPct).toBe(112.5);
    expect(nvda?.epsYoyBasis).toBe("DERIVED_Q4_IMPLIED_SHARES");
    expect(nvda?.netIncomeYoyPct).toBe(108.0);
    expect(nvda?.yoyBasis).toBe("FY2026Q4_VS_FY2025Q4");
    expect(nvda?.ttmComplete4q).toBe(true);
    expect(nvda?.hasEarningsReport).toBe(true);
    expect(nvda?.hasThesisReport).toBe(true);
    expect(nvda?.earningsReportPeriod).toBe("2026Q4");

    const amd = loaded.rows.find((r) => r.symbol === "AMD");
    expect(amd?.price).toBeNull();
    expect(amd?.hasEarningsReport).toBe(false);
  });
});
