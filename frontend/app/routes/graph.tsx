import { useCallback, useEffect, useRef, useState } from "react";
import type { Route } from "./+types/graph";
import {
  Link,
  useFetcher,
  useLocation,
  useNavigate,
  useRevalidator,
  useSearchParams,
} from "react-router";
import { DocumentsArchiveView } from "~/components/graph/documents-archive-view";
import { HurdleSwimlaneMatrix } from "~/components/graph/hurdle-swimlane-matrix";
import { ImpliedBarAndBubbles } from "~/components/graph/implied-bar-and-bubbles";
import { LogicChainDag } from "~/components/graph/logic-chain-dag";
import { PeerBenchmarkMatrix } from "~/components/graph/peer-benchmark-matrix";
import { PriceEventTimeline } from "~/components/graph/price-event-timeline";
import { ThemeCompareView } from "~/components/graph/theme-compare-view";
import { TickerGraphHeader } from "~/components/graph/ticker-graph-header";
import { TickerGraphHero } from "~/components/graph/ticker-graph-hero";
import type { GraphVersionView, GraphViewMode } from "~/components/graph/types";
import { Sidebar } from "~/components/sidebar";
import { Button } from "~/components/ui/button";
import { ReportsIcon } from "~/components/ui/icons";
import { loadTickerGraphCanvasData } from "~/utils/graph.server";
import { getReportDocument, getReportsOverview, type ReportTag } from "~/utils/reports.server";

export const meta: Route.MetaFunction = () => [
  { title: "Inversion - Ticker Graph" },
  {
    name: "description",
    content:
      "Living Verifiable Research Graph: Stage 0 Implied Bar, Hurdles, Logic Chains, and Red-Team Kill-Switches",
  },
];

export const loader = async ({ request }: Route.LoaderArgs) => {
  const url = new URL(request.url);
  const params = url.searchParams;
  const rawTag = params.get("tag");
  const requestedFile = params.get("file");
  const rawMode = params.get("mode");
  const requestedVersion = params.get("version");
  const initialSymbol = params.get("symbol")?.trim().toUpperCase() || "ALL";

  let mode: GraphViewMode = "canvas";
  if (rawMode === "compare") {
    mode = "compare";
  } else if (rawMode === "documents" || (!rawMode && (requestedFile || rawTag))) {
    mode = "documents";
  }

  const overview = await getReportsOverview();

  let tag: ReportTag =
    rawTag === "analyst" ? "analyst" : rawTag === "earnings" ? "earnings" : "thesis";
  if (!params.has("tag") && requestedFile) {
    if (overview.thesis.some((item) => item.id === requestedFile)) {
      tag = "thesis";
    } else if (overview.earnings.some((item) => item.id === requestedFile)) {
      tag = "earnings";
    } else if (overview.analyst.some((item) => item.id === requestedFile)) {
      tag = "analyst";
    }
  }

  const activeList =
    tag === "thesis" ? overview.thesis : tag === "analyst" ? overview.analyst : overview.earnings;
  let targetFileId = requestedFile;
  const belongsToActiveList = targetFileId
    ? activeList.some((item) => item.id === targetFileId)
    : false;
  if (!belongsToActiveList) {
    const symbolMatch =
      initialSymbol !== "ALL"
        ? activeList.find(
            (item) => item.symbol === initialSymbol || item.symbols.includes(initialSymbol),
          )
        : undefined;
    targetFileId = symbolMatch?.id ?? (activeList.length > 0 ? activeList[0].id : null);
  }

  const [currentDoc, canvas] = await Promise.all([
    mode === "documents" && targetFileId ? getReportDocument(targetFileId) : Promise.resolve(null),
    loadTickerGraphCanvasData(
      initialSymbol === "ALL" ? null : initialSymbol,
      requestedVersion,
      overview,
    ),
  ]);

  return {
    mode,
    tag,
    initialSymbol,
    selectedFileId: targetFileId,
    currentDoc,
    overview,
    canvas,
  };
};

export default function TickerGraphPage({ loaderData }: Route.ComponentProps) {
  const { mode, tag, initialSymbol, selectedFileId, currentDoc, overview, canvas } = loaderData;
  const [, setSearchParams] = useSearchParams();
  const revalidator = useRevalidator();
  const navigate = useNavigate();
  const location = useLocation();
  const draftFetcher = useFetcher<{ ok?: boolean; error?: string; promotedPeriod?: string }>();

  const [factOnlyMode, setFactOnlyMode] = useState(false);
  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [barsBridgeAvailable, setBarsBridgeAvailable] = useState(false);
  const [refreshingBars, setRefreshingBars] = useState(false);
  const [schedulerRunning, setSchedulerRunning] = useState(false);
  const [stoppingScheduler, setStoppingScheduler] = useState(false);
  const [activeRunPhase, setActiveRunPhase] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const revalidateRef = useRef(revalidator.revalidate);
  revalidateRef.current = revalidator.revalidate;
  const mountedRef = useRef(true);
  const refreshingBarsRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    const screenerApi = typeof window !== "undefined" ? window.electronAPI?.screener : undefined;
    setBarsBridgeAvailable(Boolean(screenerApi?.refresh));
    const api = typeof window !== "undefined" ? window.electronAPI?.scheduler : undefined;
    if (!api) {
      setBridgeAvailable(false);
      return () => {
        mountedRef.current = false;
      };
    }
    setBridgeAvailable(true);
    let cancelled = false;
    let eventReceived = false;
    void api
      .getStatus()
      .then((st) => {
        if (cancelled || eventReceived) return;
        setSchedulerRunning(Boolean(st.running));
        setActiveRunPhase(st.activeRun?.phase ?? null);
        setStoppingScheduler(st.activeRun?.phase === "cancelling");
      })
      .catch(() => {});
    const unsub = api.onSchedulerEvent((ev) => {
      if (cancelled) return;
      eventReceived = true;
      if (ev.type === "finished") {
        setSchedulerRunning(false);
        setStoppingScheduler(false);
        setActiveRunPhase(null);
        if (ev.record?.status === "cancelled") {
          setActionNotice((prev) =>
            prev && prev.includes("已发送停止指令") ? "已停止当前推演任务。" : prev,
          );
        }
        void revalidateRef.current();
      } else {
        setSchedulerRunning(true);
        const phase = ev.state?.phase ?? null;
        setActiveRunPhase(phase);
        if (phase === "cancelling") {
          setStoppingScheduler(true);
        }
      }
    });
    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsub();
    };
  }, []);

  const rawState: unknown = location.state;
  const rawFrom =
    rawState && typeof rawState === "object" && "from" in rawState ? rawState.from : undefined;
  const rawFromLabel =
    rawState && typeof rawState === "object" && "fromLabel" in rawState
      ? rawState.fromLabel
      : undefined;
  const backTarget =
    typeof rawFrom === "string" && rawFrom.startsWith("/") && !rawFrom.startsWith("//")
      ? rawFrom
      : "/screener";
  const backLabel =
    typeof rawFromLabel === "string" && rawFromLabel.trim()
      ? `返回 ${rawFromLabel.trim()}`
      : "返回 Screener";

  const handleSymbolChange = useCallback(
    (nextSym: string) => {
      const next = new URLSearchParams();
      next.set("mode", mode === "documents" ? "documents" : "canvas");
      next.set("symbol", nextSym);
      setSearchParams(next, { state: location.state });
    },
    [location.state, mode, setSearchParams],
  );

  const handleModeChange = useCallback(
    (nextMode: GraphViewMode) => {
      const next = new URLSearchParams();
      next.set("mode", nextMode);
      next.set("symbol", canvas.symbol);
      if (nextMode === "documents") {
        next.set("tag", tag);
      }
      setSearchParams(next, { state: location.state });
    },
    [canvas.symbol, location.state, setSearchParams, tag],
  );

  const handleVersionChange = useCallback(
    (nextVersion: GraphVersionView) => {
      const next = new URLSearchParams();
      next.set("mode", "canvas");
      next.set("symbol", canvas.symbol);
      next.set("version", nextVersion);
      setSearchParams(next, { state: location.state });
    },
    [canvas.symbol, location.state, setSearchParams],
  );

  const handleJumpToDocuments = useCallback(
    (targetTag: ReportTag) => {
      const next = new URLSearchParams();
      next.set("mode", "documents");
      next.set("symbol", canvas.symbol);
      next.set("tag", targetTag);
      setSearchParams(next, { state: location.state });
    },
    [canvas.symbol, location.state, setSearchParams],
  );

  const handleDocTagChange = useCallback(
    (nextTag: ReportTag) => {
      const next = new URLSearchParams();
      next.set("mode", "documents");
      next.set("tag", nextTag);
      if (canvas.symbol) next.set("symbol", canvas.symbol);
      setSearchParams(next, { state: location.state });
    },
    [canvas.symbol, location.state, setSearchParams],
  );

  const handleTriggerDeduction = useCallback(async () => {
    const api = typeof window !== "undefined" ? window.electronAPI?.scheduler : undefined;
    if (!api) return;
    setActionNotice(null);
    setStoppingScheduler(false);
    setSchedulerRunning(true);
    let keepRunning = false;
    try {
      const res = await api.runNow({
        dryRun: false,
        symbols: [canvas.symbol],
        pipelines: ["earnings_watch", "analyst_benchmark", "narrative_pulse", "thesis_deduction"],
      });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (res.inFlight) {
          keepRunning = true;
          setActionNotice("当前已有后台推演任务正在运行，请等待完成或先点击停止。");
        } else {
          setActionNotice(`触发失败: ${res.error ?? "未知错误"}`);
        }
      } else {
        const rec = res.record;
        const draftCount = rec?.cascadedDraftSymbols?.length ?? 0;
        if (rec?.status === "cancelled") {
          setActionNotice(
            draftCount > 0
              ? `已停止 ${canvas.symbol} 推演任务（停止前已生成 ${draftCount} 份草稿）。`
              : `已停止 ${canvas.symbol} 推演任务（未覆盖现有草稿）。`,
          );
        } else {
          const dueCount = rec?.dueSymbols?.length ?? 0;
          const completedCount = rec?.completedSymbols?.length ?? 0;
          const failedCount = rec?.failedSymbols?.length ?? 0;
          const detErrors = rec?.detectorErrors?.length ?? 0;
          if (dueCount === 0 && completedCount === 0) {
            setActionNotice(
              detErrors > 0
                ? `${canvas.symbol} 增量检测完成：0 项待更新（${detErrors} 项检测受限，未改动现有草稿）。`
                : `${canvas.symbol} 增量检测完成：上游财报/同业/叙事均为最新，无需重跑（未改动现有草稿）。`,
            );
          } else {
            setActionNotice(
              `${canvas.symbol} 推演完成 (${rec?.status ?? "completed"})：已完成 ${completedCount} 项，生成草稿 ${draftCount} 份${failedCount > 0 ? `，失败 ${failedCount} 项` : ""}。`,
            );
          }
        }
      }
      void revalidator.revalidate();
    } catch (err) {
      if (mountedRef.current) {
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current && !keepRunning) {
        setSchedulerRunning(false);
        setStoppingScheduler(false);
        setActiveRunPhase(null);
      }
    }
  }, [canvas.symbol, revalidator]);

  const handleStopDeduction = useCallback(async () => {
    const api = typeof window !== "undefined" ? window.electronAPI?.scheduler : undefined;
    if (!api) return;
    setStoppingScheduler(true);
    try {
      const stopped = await api.stopRun();
      if (!mountedRef.current) return;
      if (stopped) {
        setActionNotice("已发送停止指令，正在中止当前推演进程…");
      } else {
        setStoppingScheduler(false);
        setActionNotice("当前没有正在运行的推演任务。");
      }
    } catch (err) {
      if (mountedRef.current) {
        setStoppingScheduler(false);
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    }
  }, []);

  const handlePromoteDraft = useCallback(() => {
    void draftFetcher.submit(
      { intent: "promote", symbol: canvas.symbol },
      { method: "post", action: "/api/graph-draft" },
    );
  }, [canvas.symbol, draftFetcher]);

  const handleDiscardDraft = useCallback(() => {
    void draftFetcher.submit(
      { intent: "discard", symbol: canvas.symbol },
      { method: "post", action: "/api/graph-draft" },
    );
  }, [canvas.symbol, draftFetcher]);

  const handleRefreshPriceBars = useCallback(async () => {
    const screenerApi = typeof window !== "undefined" ? window.electronAPI?.screener : undefined;
    if (!screenerApi?.refresh || refreshingBarsRef.current) return;
    const targetSymbol = canvas.symbol;
    refreshingBarsRef.current = true;
    setActionNotice(null);
    setRefreshingBars(true);
    try {
      const res = await screenerApi.refresh({ symbols: [targetSymbol] });
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (res.inFlight) {
          setActionNotice("当前已有行情/日线刷新任务正在运行，请稍后再试。");
        } else {
          setActionNotice(`日线刷新失败: ${res.error ?? "未知错误"}`);
        }
      } else if (res.priceError) {
        setActionNotice(`${targetSymbol} 日线刷新部分受限: ${res.priceError}`);
        void revalidateRef.current();
      } else {
        const symbolStatus = res.requestedPriceStatuses?.[targetSymbol];
        const barsUpdated = res.barsPersistedCount ?? res.requestedPricedCount ?? 0;
        if (barsUpdated === 0 || (symbolStatus && symbolStatus !== "OK")) {
          setActionNotice(
            `${targetSymbol} 未获取到有效日线数据（状态：${symbolStatus ?? "EMPTY"}），已保留原有本地缓存。`,
          );
        } else {
          const suffix = res.requestedLatestPriceDate
            ? `（截至 ${res.requestedLatestPriceDate}）`
            : "";
          setActionNotice(`已刷新 ${targetSymbol} 日线行情缓存${suffix}。`);
          void revalidateRef.current();
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    } finally {
      refreshingBarsRef.current = false;
      if (mountedRef.current) {
        setRefreshingBars(false);
      }
    }
  }, [canvas.symbol]);

  const handleOpenSchedulerPage = useCallback(() => {
    void navigate(`/schedule?symbol=${encodeURIComponent(canvas.symbol)}`, {
      state: {
        from: `/graph?mode=canvas&symbol=${encodeURIComponent(canvas.symbol)}`,
        fromLabel: "Ticker Graph",
      },
    });
  }, [canvas.symbol, navigate]);

  const isRefreshing = revalidator.state === "loading";
  const draftBusy = draftFetcher.state !== "idle";

  return (
    <div className="app-shell flex h-screen overflow-hidden">
      <Sidebar />

      <main className="app-main flex flex-1 flex-col overflow-hidden">
        <TickerGraphHeader
          symbol={canvas.symbol}
          availableSymbols={
            canvas.availableGraphSymbols.length > 0 ? canvas.availableGraphSymbols : [canvas.symbol]
          }
          mode={mode}
          hasThesis={Boolean(canvas.activeThesis)}
          hasHurdles={Boolean(
            canvas.activeThesis && canvas.activeThesis.hurdleTrajectories.length > 0,
          )}
          factOnlyMode={factOnlyMode}
          isRefreshing={isRefreshing}
          bridgeAvailable={bridgeAvailable}
          schedulerRunning={schedulerRunning}
          stoppingScheduler={stoppingScheduler}
          activeRunPhase={activeRunPhase}
          backLabel={backLabel}
          onBack={() => {
            void navigate(backTarget);
          }}
          onSymbolChange={handleSymbolChange}
          onModeChange={handleModeChange}
          onToggleFactOnly={setFactOnlyMode}
          onRefresh={() => void revalidator.revalidate()}
          onOpenScheduler={handleOpenSchedulerPage}
          onStopDeduction={() => void handleStopDeduction()}
        />

        {mode === "canvas" && (
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-[1440px] px-8 py-7 space-y-6">
              {draftFetcher.data?.error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                  <span>{draftFetcher.data.error}</span>
                </div>
              )}

              {actionNotice && (
                <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-800 dark:text-cyan-200 flex items-center justify-between gap-3">
                  <span>{actionNotice}</span>
                  <button
                    type="button"
                    aria-label="关闭通知"
                    onClick={() => setActionNotice(null)}
                    className="shrink-0 text-cyan-700/70 hover:text-cyan-900 dark:text-cyan-300/70 dark:hover:text-cyan-100 cursor-pointer"
                  >
                    关闭
                  </button>
                </div>
              )}

              <TickerGraphHero
                symbol={canvas.symbol}
                activeVersion={canvas.activeVersion}
                thesis={canvas.activeThesis}
                hasPublished={Boolean(canvas.publishedThesis)}
                hasDraft={Boolean(canvas.draftThesis)}
                draftDiff={canvas.draftDiff}
                lineageFreshness={canvas.lineageFreshness}
                draftBusy={draftBusy}
                bridgeAvailable={bridgeAvailable}
                schedulerRunning={schedulerRunning}
                onVersionChange={handleVersionChange}
                onTriggerDeduction={() => void handleTriggerDeduction()}
                onPromoteDraft={handlePromoteDraft}
                onDiscardDraft={handleDiscardDraft}
                onJumpToDocuments={handleJumpToDocuments}
              />

              {canvas.activeThesis ? (
                <>
                  <ImpliedBarAndBubbles thesis={canvas.activeThesis} />
                  <PeerBenchmarkMatrix
                    symbol={canvas.symbol}
                    groups={canvas.activeThesis.peerBenchmarks}
                    onOpenCompareTab={() => handleModeChange("compare")}
                    onOpenScheduler={handleOpenSchedulerPage}
                  />
                  <HurdleSwimlaneMatrix
                    thesis={canvas.activeThesis}
                    summaries={canvas.earningsSummaries}
                    hasVerifiedSecFacts={canvas.hasVerifiedSecFacts}
                    secVerificationStatus={canvas.secVerificationStatus}
                  />
                  <LogicChainDag
                    thesis={canvas.activeThesis}
                    logicChain={canvas.activeLogicChain}
                    factOnlyMode={factOnlyMode}
                  />
                  <PriceEventTimeline
                    symbol={canvas.symbol}
                    priceBars={canvas.priceBars}
                    timelineMarkers={canvas.timelineMarkers}
                    logicChain={canvas.activeLogicChain}
                    narrative={canvas.narrative}
                    thesis={canvas.activeThesis}
                    canRefreshBars={barsBridgeAvailable}
                    refreshingBars={refreshingBars}
                    onRefreshBars={() => void handleRefreshPriceBars()}
                  />
                </>
              ) : (
                <div className="flex items-center justify-center py-16">
                  <div
                    className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm p-8 text-center max-w-md space-y-3"
                    style={{ borderColor: "var(--shell-border)" }}
                  >
                    <div className="mx-auto flex size-10 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30">
                      <ReportsIcon size={20} />
                    </div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      尚未为 <span className="font-mono tabular-nums">{canvas.symbol}</span>{" "}
                      编译活体投研图谱
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      可在{" "}
                      <Link to="/" className="text-cyan-600 dark:text-cyan-400 hover:underline">
                        Agent Alpha
                      </Link>{" "}
                      运行 Stage 0–5 推演，或前往{" "}
                      <Link
                        to={`/schedule?symbol=${encodeURIComponent(canvas.symbol)}`}
                        state={{
                          from: `/graph?mode=canvas&symbol=${encodeURIComponent(canvas.symbol)}`,
                          fromLabel: "Ticker Graph",
                        }}
                        className="text-cyan-600 dark:text-cyan-400 hover:underline"
                      >
                        定时流水线
                      </Link>{" "}
                      一键拉取基石并生成草稿。
                    </p>
                    {canvas.lineageFreshness.analyst.status === "fresh" && (
                      <div className="pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => handleJumpToDocuments("analyst")}
                          className="h-7 px-3 text-xs"
                        >
                          查看关联同业研报 ({canvas.lineageFreshness.analyst.label})
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {mode === "compare" && (
          <ThemeCompareView
            groups={canvas.themeCompareGroups}
            onSelectSymbol={(sym) => {
              const next = new URLSearchParams();
              next.set("mode", "canvas");
              next.set("symbol", sym);
              setSearchParams(next, { state: location.state });
            }}
          />
        )}

        {mode === "documents" && (
          <DocumentsArchiveView
            tag={tag}
            initialSymbol={initialSymbol}
            selectedFileId={selectedFileId}
            currentDoc={currentDoc}
            overview={overview}
            onTagChange={handleDocTagChange}
          />
        )}
      </main>
    </div>
  );
}
