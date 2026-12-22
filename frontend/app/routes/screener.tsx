import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useFetcher, useRevalidator, useSearchParams } from "react-router";
import type { Route } from "./+types/screener";
import { Sidebar } from "~/components/sidebar";
import { ScreenerSubHeader } from "~/components/screener/screener-sub-header";
import { ScreenerTable } from "~/components/screener/screener-table";
import { Button, buttonVariants } from "~/components/ui/button";
import { ScheduleIcon, ScreenerIcon } from "~/components/ui/icons";
import { cn } from "~/lib/utils";
import { loadScreenerRows } from "~/utils/screener.server";
import {
  getWatchlistOverview,
  resolveActiveGroup,
  resolveDisplayGroups,
  resolveSymbolsForGroup,
  STARRED_GROUP_NAME,
} from "~/utils/watchlist.server";

export function meta(_args: Route.MetaArgs) {
  return [
    { title: "Inversion - Screener" },
    {
      name: "description",
      content: "Watchlist screener, valuation snapshot, and automated starred earnings tracking",
    },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { starred, groups, allSymbols } = getWatchlistOverview();
  const url = new URL(request.url);
  const requestedGroup = url.searchParams.get("group");
  const activeGroup = resolveActiveGroup(requestedGroup, groups, starred);
  const groupSymbols = resolveSymbolsForGroup(activeGroup, groups, starred);
  const screener = await loadScreenerRows(groupSymbols);
  return {
    starred,
    groups,
    allSymbols,
    displayGroups: resolveDisplayGroups(groups),
    activeGroup,
    starredGroupName: STARRED_GROUP_NAME,
    screener,
  };
}

export default function ScreenerRoute({ loaderData }: Route.ComponentProps) {
  const { starred, groups, allSymbols, displayGroups, activeGroup, starredGroupName, screener } =
    loaderData;
  const [, setSearchParams] = useSearchParams();
  const revalidator = useRevalidator();
  const watchlistFetcher = useFetcher<{
    ok?: boolean;
    error?: string;
    watchlist?: { groups: Array<{ name: string }> };
  }>();
  const starredFetcher = useFetcher<{ starred?: string[]; error?: string }>();

  const pendingGroupRef = useRef<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [dismissedWatchlistData, setDismissedWatchlistData] =
    useState<typeof watchlistFetcher.data>(undefined);
  const [dismissedStarredData, setDismissedStarredData] =
    useState<typeof starredFetcher.data>(undefined);

  useEffect(() => {
    setBridgeAvailable(typeof window !== "undefined" && Boolean(window.electronAPI?.screener));
  }, []);

  useEffect(() => {
    if (watchlistFetcher.state === "idle" && pendingGroupRef.current) {
      const targetGroup = pendingGroupRef.current;
      pendingGroupRef.current = null;
      if (watchlistFetcher.data?.ok) {
        setSearchParams({ group: targetGroup });
      }
    }
  }, [watchlistFetcher.state, watchlistFetcher.data, setSearchParams]);

  const isStarredTab = activeGroup === starredGroupName;
  const mutationBusy = watchlistFetcher.state !== "idle" || starredFetcher.state !== "idle";

  const groupItems = useMemo(() => {
    const groupCountMap = new Map(groups.map((g) => [g.name, g.symbols.length]));
    return displayGroups.map((name) => ({
      name,
      count: name === starredGroupName ? starred.length : (groupCountMap.get(name) ?? 0),
    }));
  }, [displayGroups, groups, starred.length, starredGroupName]);

  const handleGroupChange = useCallback(
    (nextGroup: string) => {
      setSearchParams({ group: nextGroup });
    },
    [setSearchParams],
  );

  const handleRefreshSnapshot = useCallback(async () => {
    const api = typeof window !== "undefined" ? window.electronAPI?.screener : undefined;
    if (!api) return;
    setRefreshing(true);
    setRefreshError(null);
    setRefreshNotice(null);
    try {
      const result = await api.refresh({ symbols: allSymbols });
      if (!result.ok) {
        setRefreshError(result.error ?? "刷新 Screener 快照失败");
        return;
      }
      if (result.priceError) {
        setRefreshError(result.priceError);
      }
      const pricedSummary =
        typeof result.pricedCount === "number"
          ? `${result.pricedCount}/${result.symbolCount ?? allSymbols.length}`
          : `${result.symbolCount ?? allSymbols.length}`;
      setRefreshNotice(
        `已更新 ${pricedSummary} 只标的现价与估值数据` +
          (result.latestPriceDate ? `（最新交易日 ${result.latestPriceDate}）` : "") +
          (result.omdoError ? ` · OMDO 提示: ${result.omdoError}` : ""),
      );
      void revalidator.revalidate();
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }, [allSymbols, revalidator]);

  const handleToggleStarred = useCallback(
    (symbol: string) => {
      setLocalError(null);
      void starredFetcher.submit({ symbol }, { method: "post", action: "/api/starred" });
    },
    [starredFetcher],
  );

  const handleAddSymbol = useCallback(
    (symbol: string): boolean => {
      const clean = symbol.trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(clean) || clean.includes("..")) {
        setLocalError("标的代码不合法（仅允许 1-12 位字母、数字、点或短横线）");
        return false;
      }
      setLocalError(null);
      if (isStarredTab) {
        if (!starred.includes(clean)) {
          void starredFetcher.submit({ symbol: clean }, { method: "post", action: "/api/starred" });
        }
        return true;
      }
      void watchlistFetcher.submit(
        { intent: "add_symbol", group: activeGroup, symbol: clean },
        { method: "post", action: "/api/watchlist" },
      );
      return true;
    },
    [activeGroup, isStarredTab, starred, starredFetcher, watchlistFetcher],
  );

  const handleRemoveFromGroup = useCallback(
    (symbol: string) => {
      setLocalError(null);
      void watchlistFetcher.submit(
        { intent: "remove_symbol", group: activeGroup, symbol },
        { method: "post", action: "/api/watchlist" },
      );
    },
    [activeGroup, watchlistFetcher],
  );

  const handleAddGroup = useCallback(
    (group: string) => {
      const normalized = group.trim().replace(/\s+/g, " ");
      setLocalError(null);
      pendingGroupRef.current = normalized;
      void watchlistFetcher.submit(
        { intent: "add_group", group: normalized },
        { method: "post", action: "/api/watchlist" },
      );
    },
    [watchlistFetcher],
  );

  const handleDeleteGroup = useCallback(
    (group: string) => {
      setLocalError(null);
      pendingGroupRef.current = starredGroupName;
      void watchlistFetcher.submit(
        { intent: "delete_group", group },
        { method: "post", action: "/api/watchlist" },
      );
    },
    [starredGroupName, watchlistFetcher],
  );

  const visibleWatchlistError =
    watchlistFetcher.data && watchlistFetcher.data !== dismissedWatchlistData
      ? (watchlistFetcher.data.error ?? null)
      : null;
  const visibleStarredError =
    starredFetcher.data && starredFetcher.data !== dismissedStarredData
      ? (starredFetcher.data.error ?? null)
      : null;

  const hardErrors = [refreshError, localError, visibleWatchlistError, visibleStarredError].filter(
    (msg): msg is string => Boolean(msg),
  );

  const degradedWarnings = [
    screener.priceError,
    screener.reportsError,
    screener.omdoError ? `OMDO 状态提示：${screener.omdoError}` : null,
  ].filter((msg): msg is string => Boolean(msg));

  const statusDotClass =
    screener.snapshotStatus === "corrupt"
      ? "bg-rose-500"
      : screener.snapshotStatus === "missing" ||
          Boolean(screener.priceError || screener.omdoError || screener.reportsError)
        ? "bg-amber-500"
        : "bg-emerald-500";

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <header className="app-header">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex size-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30">
              <ScreenerIcon size={18} />
            </div>
            <div className="min-w-0 flex flex-wrap items-center gap-3">
              <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Screener
              </h1>
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                <span className={cn("size-1.5 rounded-full shrink-0", statusDotClass)} />
                <span>
                  {screener.rows.length} / {allSymbols.length} 只
                </span>
                {screener.latestPriceDate && (
                  <span
                    title={screener.generatedAt ? `快照生成于 ${screener.generatedAt}` : undefined}
                  >
                    · 行情 {screener.latestPriceDate}
                  </span>
                )}
                {screener.snapshotStatus === "missing" && <span>· 暂无快照</span>}
                {screener.snapshotStatus === "corrupt" && (
                  <span className="text-rose-600 dark:text-rose-400">· 快照损坏</span>
                )}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/schedule"
              state={{ from: "/screener", fromLabel: "Screener" }}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <ScheduleIcon size={14} />
              <span>定时流水线</span>
            </Link>
            <Button
              type="button"
              size="sm"
              disabled={!bridgeAvailable || refreshing || allSymbols.length === 0}
              onClick={() => void handleRefreshSnapshot()}
              title={!bridgeAvailable ? "需在 Electron 桌面端内运行刷新脚本" : undefined}
            >
              {refreshing ? "刷新中..." : "刷新行情与估值"}
            </Button>
          </div>
        </header>

        <ScreenerSubHeader
          groups={groupItems}
          activeGroup={activeGroup}
          busy={mutationBusy}
          onGroupChange={handleGroupChange}
          onAddGroup={handleAddGroup}
        />

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1440px] px-8 py-7 space-y-6">
            {refreshNotice && (
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-800 dark:text-cyan-200 flex items-center justify-between gap-3">
                <span>{refreshNotice}</span>
                <button
                  type="button"
                  onClick={() => setRefreshNotice(null)}
                  className="text-cyan-700/70 hover:text-cyan-900 dark:text-cyan-300/70 dark:hover:text-cyan-100 shrink-0"
                >
                  关闭
                </button>
              </div>
            )}

            {hardErrors.length > 0 && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                <span>{hardErrors.join(" · ")}</span>
                <button
                  type="button"
                  onClick={() => {
                    setRefreshError(null);
                    setLocalError(null);
                    if (watchlistFetcher.data?.error) {
                      setDismissedWatchlistData(watchlistFetcher.data);
                    }
                    if (starredFetcher.data?.error) {
                      setDismissedStarredData(starredFetcher.data);
                    }
                  }}
                  className="text-rose-600/70 hover:text-rose-900 dark:text-rose-300/70 dark:hover:text-rose-100 shrink-0"
                >
                  关闭
                </button>
              </div>
            )}

            {degradedWarnings.length > 0 && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                {degradedWarnings.join(" · ")}
              </div>
            )}

            <ScreenerTable
              rows={screener.rows}
              starred={starred}
              activeGroup={activeGroup}
              isStarredTab={isStarredTab}
              snapshotStatus={screener.snapshotStatus}
              bridgeAvailable={bridgeAvailable}
              refreshing={refreshing}
              canRefreshSnapshot={allSymbols.length > 0}
              busy={mutationBusy}
              onToggleStarred={handleToggleStarred}
              onAddSymbol={handleAddSymbol}
              onRemoveFromGroup={!isStarredTab ? handleRemoveFromGroup : undefined}
              onDeleteGroup={!isStarredTab ? handleDeleteGroup : undefined}
              onRefreshSnapshot={() => void handleRefreshSnapshot()}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
