import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it, vi } from "vitest";
import ScreenerRoute from "~/routes/screener";
import { ScreenerSubHeader } from "~/components/screener/screener-sub-header";
import { ScreenerTable } from "~/components/screener/screener-table";
import type { ScreenerRowData } from "~/utils/screener.server";

function makeRow(overrides: Partial<ScreenerRowData> = {}): ScreenerRowData {
  return {
    symbol: "NVDA",
    price: 135.5,
    priceDate: "2026-12-18",
    chg1dPct: 2.1,
    chg1mPct: 8.4,
    chgYtdPct: 18.2,
    rsi14: 61.3,
    drawdownPct: -4.2,
    drawdown3yPctile: 88,
    marketCapUsd: 3_300_000_000_000,
    valuationBasis: "TTM",
    ratiosBasis: "TTM_AND_LATEST_BS",
    peTtm: 44.2,
    psTtm: 25.1,
    pFcfTtm: 48.0,
    fcfYieldPct: 2.08,
    peFy: 49.0,
    psFy: 28.0,
    pFcfFy: 50.0,
    fcfYieldFyPct: 1.9,
    grossMarginPct: 75.0,
    operatingMarginPct: 62.0,
    revenueYoyPct: 94.0,
    epsYoyPct: 112.5,
    netIncomeYoyPct: 108.0,
    yoyBasis: "FY2026Q4_VS_FY2025Q4",
    epsYoyBasis: "DERIVED_Q4_IMPLIED_SHARES",
    ttmComplete4q: true,
    latestFiscalPeriod: "FY2026Q4",
    latestPeriodEnd: "2026-01-25",
    priceStatus: "OK",
    omdoStatus: "OK",
    earningsReportPeriod: "2026Q4",
    earningsReportDate: "2026-02-26",
    hasEarningsReport: true,
    hasThesisReport: true,
    ...overrides,
  };
}

describe("ScreenerSubHeader", () => {
  it("renders group tabs with tabular counts, aligned padding, and progressive create-group button", () => {
    const markup = renderToStaticMarkup(
      <ScreenerSubHeader
        groups={[
          { name: "★ Starred", count: 5 },
          { name: "Mag 7", count: 7 },
        ]}
        activeGroup="★ Starred"
        busy={false}
        onGroupChange={vi.fn()}
        onAddGroup={vi.fn()}
      />,
    );

    expect(markup).toContain("max-w-[1440px] px-8");
    expect(markup).toContain("★ Starred");
    expect(markup).toContain("Mag 7");
    expect(markup).toContain("tabular-nums");
    expect(markup).toContain("+ 新建分组");
    expect(markup).not.toContain("分组名称...");
  });
});

describe("ScreenerTable", () => {
  it("aligns numeric metrics with tabular-nums, sticky opaque columns, accessible sorting, segmented lens, and consolidated 20-F indicator", () => {
    const rows: ScreenerRowData[] = [
      makeRow(),
      makeRow({
        symbol: "TSM",
        price: 192.4,
        marketCapUsd: 980_000_000_000,
        ratiosBasis: "FY_ANNUAL_FALLBACK",
        valuationBasis: "FY_ANNUAL_FALLBACK",
        peTtm: null,
        peFy: 24.5,
        psTtm: null,
        psFy: 9.8,
        fcfYieldPct: null,
        fcfYieldFyPct: 3.1,
        epsYoyPct: null,
        netIncomeYoyPct: 36.2,
        yoyBasis: "FY2025_VS_FY2024",
        latestFiscalPeriod: "FY2025",
        hasEarningsReport: false,
        hasThesisReport: false,
      }),
    ];

    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <ScreenerTable
            rows={rows}
            starred={["NVDA"]}
            activeGroup="Semiconductors"
            isStarredTab={false}
            snapshotStatus="ok"
            bridgeAvailable={false}
            refreshing={false}
            onToggleStarred={vi.fn()}
            onAddSymbol={vi.fn()}
            onRemoveFromGroup={vi.fn()}
            onDeleteGroup={vi.fn()}
          />
        ),
      },
    ]);

    const markup = renderToStaticMarkup(<Stub initialEntries={["/"]} />);

    expect(markup).toContain("tabular-nums");
    expect(markup).toContain("text-right");
    expect(markup).toContain("$135.50");
    expect(markup).toContain("w-12 min-w-12 max-w-12 pl-5 pr-2 sticky left-0");
    expect(markup).toContain("sticky left-12");
    expect(markup).toContain("bg-white dark:bg-slate-900");
    expect(markup).toContain('aria-sort="descending"');
    expect(markup).toContain('<button type="button"');
    expect(markup).toContain("全部");
    expect(markup).toContain("动量");
    expect(markup).toContain("基本面与估值");
    expect(markup).toContain("删除分组");
    expect(markup).toContain("移除");
    expect(markup).toContain("NI</span>");
    expect(markup).toContain("· 20-F");
    expect(markup).toContain("回撤3Y分位");
    expect(markup).toContain("当前回撤深度在近 3 年（750 交易日）中的历史分位");
    expect(markup).not.toContain(">FY<");
  });

  it("sorts undefined/null marketCapUsd rows last under default descending sort", () => {
    const rows: ScreenerRowData[] = [
      makeRow({ symbol: "NULLCAP", marketCapUsd: null }),
      makeRow({ symbol: "BIGCAP", marketCapUsd: 100_000_000_000 }),
    ];

    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <ScreenerTable
            rows={rows}
            starred={[]}
            activeGroup="★ Starred"
            isStarredTab={true}
            snapshotStatus="ok"
            bridgeAvailable={false}
            refreshing={false}
            onToggleStarred={vi.fn()}
            onAddSymbol={vi.fn()}
          />
        ),
      },
    ]);

    const markup = renderToStaticMarkup(<Stub initialEntries={["/"]} />);
    const bigIdx = markup.indexOf("BIGCAP");
    const nullIdx = markup.indexOf("NULLCAP");
    expect(bigIdx).toBeGreaterThan(-1);
    expect(nullIdx).toBeGreaterThan(bigIdx);
    expect(markup).not.toContain("删除分组");
    expect(markup).not.toContain(">移除<");
  });

  it("renders empty group state, missing-snapshot CTA, and corrupt browser-preview guidance", () => {
    const MissingStub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <ScreenerTable
            rows={[]}
            starred={["NVDA"]}
            activeGroup="★ Starred"
            isStarredTab={true}
            snapshotStatus="missing"
            bridgeAvailable={true}
            refreshing={false}
            canRefreshSnapshot={true}
            onToggleStarred={vi.fn()}
            onAddSymbol={vi.fn()}
            onRefreshSnapshot={vi.fn()}
          />
        ),
      },
    ]);

    const missingMarkup = renderToStaticMarkup(<MissingStub initialEntries={["/"]} />);
    expect(missingMarkup).toContain("尚未生成行情与估值快照，当前仅展示自选标的清单。");
    expect(missingMarkup).toContain("立即刷新行情");
    expect(missingMarkup).toContain("当前分组暂无标的，请在右上角输入代码添加或点亮星标。");

    const CorruptStub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <ScreenerTable
            rows={[makeRow({ price: null })]}
            starred={[]}
            activeGroup="★ Starred"
            isStarredTab={true}
            snapshotStatus="corrupt"
            bridgeAvailable={false}
            refreshing={false}
            onToggleStarred={vi.fn()}
            onAddSymbol={vi.fn()}
          />
        ),
      },
    ]);

    const corruptMarkup = renderToStaticMarkup(<CorruptStub initialEntries={["/"]} />);
    expect(corruptMarkup).toContain("本地行情快照文件已损坏，请重新刷新以恢复价格与估值指标。");
    expect(corruptMarkup).toContain("纯浏览器预览模式 · 需在桌面端刷新");
  });
});

describe("ScreenerRoute DESIGN.md SSR layout", () => {
  it("renders flat header status strip without header badges and preserves degraded upstream warnings", () => {
    const loaderPayload = {
      starred: ["NVDA"],
      groups: [{ name: "Mag 7", symbols: ["NVDA", "AAPL"] }],
      allSymbols: ["NVDA", "AAPL"],
      displayGroups: ["★ Starred", "Mag 7"],
      activeGroup: "★ Starred",
      starredGroupName: "★ Starred",
      screener: {
        snapshotStatus: "ok" as const,
        latestPriceDate: "2026-12-18",
        generatedAt: "2026-12-18T16:30:00-05:00",
        priceError: "AAPL 行情超时",
        omdoError: "OMDO BYOK 速率限制",
        reportsError: null,
        rows: [makeRow()],
      },
    };

    const Stub = createRoutesStub([
      {
        id: "screener",
        path: "/screener",
        loader: () => loaderPayload,
        Component: ScreenerRoute as never,
      },
    ]);

    const html = renderToStaticMarkup(
      <Stub
        initialEntries={["/screener"]}
        hydrationData={{
          loaderData: {
            screener: loaderPayload,
          },
        }}
      />,
    );

    expect(html).toContain("Screener");
    expect(html).toContain("1 / 2 只");
    expect(html).toContain("· 行情 2026-12-18");
    expect(html).not.toContain('data-slot="badge" href');
    expect(html).toContain("AAPL 行情超时");
    expect(html).toContain("OMDO 状态提示：OMDO BYOK 速率限制");
    expect(html).toContain("定时流水线");
    expect(html).toContain("刷新行情与估值");
  });
});
