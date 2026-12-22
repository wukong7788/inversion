import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRevalidator, useSearchParams } from "react-router";
import type { Route } from "./+types/schedule";
import { Sidebar } from "~/components/sidebar";
import {
  ALL_PIPELINES,
  DEFAULT_SCHEDULER_FORM,
  type ManualTriggerDraft,
  extractDueSummary,
  extractUpToDateSummary,
  formatRunStatusLabel,
  isRecordObj,
  mergeSchedulerSettings,
  parseSchedulerActiveRun,
  parseSchedulerLogEntry,
  parseSchedulerLogsResponse,
  parseSchedulerRunRecord,
  parseSchedulerStatus,
} from "~/components/schedule/constants";
import { ManualTriggerPanel } from "~/components/schedule/manual-trigger-panel";
import { PendingDraftsCard } from "~/components/schedule/pending-drafts-card";
import { PipelineConfigPanel } from "~/components/schedule/pipeline-config-panel";
import { RecentRunsCard } from "~/components/schedule/recent-runs-card";
import { RunLogsPanel } from "~/components/schedule/run-logs-panel";
import { Button } from "~/components/ui/button";
import { ScheduleIcon } from "~/components/ui/icons";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import { isValidGraphSymbol, listPendingGraphDrafts } from "~/utils/graph-draft.server";
import { listGraphAvailableSymbols } from "~/utils/graph.server";
import { getWatchlistOverview } from "~/utils/watchlist.server";

type ScheduleTab = "run" | "logs" | "drafts" | "config";

function resolveScheduleTab(raw: string | null): ScheduleTab {
  if (raw === "logs" || raw === "drafts" || raw === "config") return raw;
  return "run";
}

function mergeLogEntries(
  fetched: SchedulerLogEntry[],
  existing: SchedulerLogEntry[],
): SchedulerLogEntry[] {
  if (existing.length === 0) {
    return fetched.length > 1000 ? fetched.slice(-1000) : fetched;
  }
  const seen = new Set(fetched.map((e) => e.id));
  const merged = [...fetched];
  for (const item of existing) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged.length > 1000 ? merged.slice(-1000) : merged;
}

export function meta(_args: Route.MetaArgs) {
  return [
    { title: "Inversion - Schedule" },
    {
      name: "description",
      content: "Research pipeline scheduling, scoped manual execution, and batch draft approval",
    },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const initialSymbol = isValidGraphSymbol(url.searchParams.get("symbol"));

  const [{ starred, groups, allSymbols }, graphSymbols, pendingDrafts] = await Promise.all([
    Promise.resolve(getWatchlistOverview()),
    listGraphAvailableSymbols(),
    listPendingGraphDrafts(),
  ]);

  const knownSymbols = Array.from(new Set([...allSymbols, ...graphSymbols])).sort();

  return {
    starred,
    groups,
    allSymbols,
    knownSymbols,
    initialSymbol,
    pendingDrafts,
  };
}

export default function ScheduleRoute({ loaderData }: Route.ComponentProps) {
  const { starred, groups, allSymbols, knownSymbols, initialSymbol, pendingDrafts } = loaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const revalidator = useRevalidator();

  const activeTab = resolveScheduleTab(searchParams.get("tab"));

  const [bridgeAvailable, setBridgeAvailable] = useState(false);
  const [status, setStatus] = useState<SchedulerStatus | null>(null);
  const [savedFormSnapshot, setSavedFormSnapshot] = useState(() =>
    JSON.stringify(mergeSchedulerSettings(DEFAULT_SCHEDULER_FORM)),
  );
  const [form, setForm] = useState(() => mergeSchedulerSettings(DEFAULT_SCHEDULER_FORM));
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsMainRestart, setNeedsMainRestart] = useState(false);
  const [lastDetectedDue, setLastDetectedDue] = useState<string[] | null>(null);
  const [lastDetectedUpToDate, setLastDetectedUpToDate] = useState<string[] | null>(null);
  const [selectedLogRunId, setSelectedLogRunId] = useState<string | null>(null);
  const [logEntries, setLogEntries] = useState<SchedulerLogEntry[]>([]);
  const [activeRunLogEntries, setActiveRunLogEntries] = useState<SchedulerLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [manualDraft, setManualDraft] = useState<ManualTriggerDraft>(() => ({
    scopeType: initialSymbol ? "symbol" : "starred",
    selectedGroup: groups[0]?.name ?? "",
    symbolInput: initialSymbol ?? "",
    selectedPipelines: ALL_PIPELINES,
    smartSkip: true,
    overrideMaxConcurrency: null,
  }));

  const prevInitialSymbolRef = useRef<string | null>(initialSymbol);
  useEffect(() => {
    if (initialSymbol && initialSymbol !== prevInitialSymbolRef.current) {
      setManualDraft((prev) => ({
        ...prev,
        scopeType: "symbol",
        symbolInput: initialSymbol,
      }));
    }
    prevInitialSymbolRef.current = initialSymbol;
  }, [initialSymbol]);

  const selectedLogRunIdRef = useRef<string | null>(selectedLogRunId);
  selectedLogRunIdRef.current = selectedLogRunId;

  const mountedRef = useRef(true);
  const logFetchSeqRef = useRef(0);
  const lastAutoFollowedRunIdRef = useRef<string | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const fallbackFetchedRunIdRef = useRef<string | null>(null);
  const skipNextTabFetchRef = useRef(false);

  const revalidateRef = useRef(revalidator.revalidate);
  revalidateRef.current = revalidator.revalidate;

  const hydrateActiveRunLogs = useCallback(async (runId: string) => {
    const api = typeof window !== "undefined" ? window.electronAPI?.scheduler : undefined;
    if (!api) return;
    try {
      const res: unknown = await api.getLogs({ runId, limit: 500 });
      if (!mountedRef.current || activeRunIdRef.current !== runId) return;
      const parsed = parseSchedulerLogsResponse(res);
      if (!parsed || !parsed.ok) {
        if (fallbackFetchedRunIdRef.current === runId) {
          fallbackFetchedRunIdRef.current = null;
        }
        return;
      }
      setActiveRunLogEntries((prev) => mergeLogEntries(parsed.entries, prev));
    } catch {
      if (mountedRef.current && fallbackFetchedRunIdRef.current === runId) {
        fallbackFetchedRunIdRef.current = null;
      }
    }
  }, []);

  const fetchLogsForRun = useCallback(
    async (targetRunId?: string | null, opts?: { merge?: boolean }) => {
      const api = typeof window !== "undefined" ? window.electronAPI?.scheduler : undefined;
      if (!api) return;
      const seq = ++logFetchSeqRef.current;
      setLogsLoading(true);
      try {
        const res: unknown = await api.getLogs({ runId: targetRunId ?? null, limit: 500 });
        if (!mountedRef.current || seq !== logFetchSeqRef.current) return;
        const parsed = parseSchedulerLogsResponse(res);
        if (!parsed) return;
        if (!parsed.ok && parsed.error) {
          setErrorMsg(parsed.error);
          return;
        }
        setNeedsMainRestart(false);
        const shouldMerge =
          Boolean(opts?.merge) ||
          (parsed.runId !== null && parsed.runId === selectedLogRunIdRef.current);
        if (parsed.runId) {
          selectedLogRunIdRef.current = parsed.runId;
          setSelectedLogRunId(parsed.runId);
        }
        setLogEntries((prev) =>
          shouldMerge
            ? mergeLogEntries(parsed.entries, prev)
            : parsed.entries.length > 1000
              ? parsed.entries.slice(-1000)
              : parsed.entries,
        );
      } catch (err) {
        if (!mountedRef.current || seq !== logFetchSeqRef.current) return;
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes("No handler registered")) {
          setNeedsMainRestart(true);
          setErrorMsg(
            "Electron 主进程尚未加载最新的调度日志接口（仅前端热更新不会重载主进程），请重启桌面端应用后重试。",
          );
        } else {
          setNeedsMainRestart(false);
          setErrorMsg(message);
        }
      } finally {
        if (mountedRef.current && seq === logFetchSeqRef.current) {
          setLogsLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    const api = typeof window !== "undefined" ? window.electronAPI?.scheduler : undefined;
    if (!api) {
      setBridgeAvailable(false);
      return () => {
        mountedRef.current = false;
      };
    }
    setBridgeAvailable(true);
    let cancelled = false;

    void api
      .getStatus()
      .then((nextStatus: unknown) => {
        if (cancelled || !mountedRef.current) return;
        const parsed = parseSchedulerStatus(nextStatus);
        if (!parsed) return;
        setStatus(parsed);
        const merged = mergeSchedulerSettings(parsed.settings);
        setForm(merged);
        setSavedFormSnapshot(JSON.stringify(merged));
        if (parsed.activeRun && !lastAutoFollowedRunIdRef.current) {
          lastAutoFollowedRunIdRef.current = parsed.activeRun.runId;
          selectedLogRunIdRef.current = parsed.activeRun.runId;
          setSelectedLogRunId(parsed.activeRun.runId);
        }
        if (parsed.activeRun) {
          if (activeRunIdRef.current !== parsed.activeRun.runId) {
            activeRunIdRef.current = parsed.activeRun.runId;
            setActiveRunLogEntries([]);
          }
          if (
            (!parsed.activeRun.symbolPipelineStates ||
              Object.keys(parsed.activeRun.symbolPipelineStates).length === 0) &&
            fallbackFetchedRunIdRef.current !== parsed.activeRun.runId
          ) {
            fallbackFetchedRunIdRef.current = parsed.activeRun.runId;
            void hydrateActiveRunLogs(parsed.activeRun.runId);
          }
        }
      })
      .catch((err) => {
        if (!cancelled && mountedRef.current) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      });

    const unsubscribe = api.onSchedulerEvent((event: unknown) => {
      if (cancelled || !mountedRef.current || !isRecordObj(event)) return;
      const nextActive = parseSchedulerActiveRun(event.state);
      if (nextActive) {
        setStatus((prev) => (prev ? { ...prev, running: true, activeRun: nextActive } : prev));
        if (activeRunIdRef.current !== nextActive.runId) {
          activeRunIdRef.current = nextActive.runId;
          setActiveRunLogEntries([]);
        }
        if (nextActive.runId !== lastAutoFollowedRunIdRef.current) {
          lastAutoFollowedRunIdRef.current = nextActive.runId;
          selectedLogRunIdRef.current = nextActive.runId;
          setSelectedLogRunId(nextActive.runId);
          setLogEntries([]);
        }
        if (
          (!nextActive.symbolPipelineStates ||
            Object.keys(nextActive.symbolPipelineStates).length === 0) &&
          fallbackFetchedRunIdRef.current !== nextActive.runId
        ) {
          fallbackFetchedRunIdRef.current = nextActive.runId;
          void hydrateActiveRunLogs(nextActive.runId);
        }
      }
      if (event.type === "log") {
        const entry = parseSchedulerLogEntry(event.entry);
        if (!entry) return;
        if (activeRunIdRef.current && entry.runId === activeRunIdRef.current) {
          setActiveRunLogEntries((prev) => {
            if (prev.some((item) => item.id === entry.id)) return prev;
            const next = [...prev, entry];
            return next.length > 1000 ? next.slice(-1000) : next;
          });
        }
        const viewingId = selectedLogRunIdRef.current;
        if (!viewingId || viewingId === entry.runId) {
          if (!viewingId) {
            selectedLogRunIdRef.current = entry.runId;
            setSelectedLogRunId(entry.runId);
          }
          setLogEntries((prev) => {
            if (prev.some((item) => item.id === entry.id)) return prev;
            const next = [...prev, entry];
            return next.length > 1000 ? next.slice(-1000) : next;
          });
        }
      } else if (event.type === "detected") {
        setLastDetectedDue(extractDueSummary(event.detection));
        setLastDetectedUpToDate(extractUpToDateSummary(event.detection));
      } else if (event.type === "finished") {
        activeRunIdRef.current = null;
        fallbackFetchedRunIdRef.current = null;
        setActiveRunLogEntries([]);
        const finishedRec = parseSchedulerRunRecord(event.record);
        const finishedRunId = finishedRec?.runId ?? null;
        if (finishedRec) {
          setStatus((prev) =>
            prev
              ? {
                  ...prev,
                  running: false,
                  activeRun: null,
                  recentRuns: [
                    finishedRec,
                    ...prev.recentRuns.filter((r) => r.runId !== finishedRec.runId),
                  ].slice(0, 20),
                }
              : prev,
          );
        }
        void api
          .getStatus()
          .then((fresh: unknown) => {
            if (cancelled || !mountedRef.current) return;
            const parsed = parseSchedulerStatus(fresh);
            if (parsed) setStatus(parsed);
          })
          .catch((err) => {
            if (!cancelled && mountedRef.current) {
              setErrorMsg(err instanceof Error ? err.message : String(err));
            }
          });
        if (finishedRunId && selectedLogRunIdRef.current === finishedRunId) {
          void fetchLogsForRun(finishedRunId, { merge: true });
        }
        void revalidateRef.current();
      }
    });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      unsubscribe();
    };
  }, [fetchLogsForRun, hydrateActiveRunLogs]);

  useEffect(() => {
    if (activeTab !== "logs" || !bridgeAvailable) return;
    if (skipNextTabFetchRef.current) {
      skipNextTabFetchRef.current = false;
      return;
    }
    void fetchLogsForRun(selectedLogRunIdRef.current, { merge: true });
  }, [activeTab, bridgeAvailable, fetchLogsForRun]);

  const handleTabChange = useCallback(
    (nextTab: string) => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "run") {
        next.delete("tab");
      } else {
        next.set("tab", nextTab);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSave = useCallback(async () => {
    const api = window.electronAPI?.scheduler;
    if (!api) return;
    setSaving(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const ew = form.pipelines.earnings_watch;
      const payload: Partial<SchedulerSettings> = {
        ...form,
        enabled: ew.enabled,
        scheduleType: ew.scheduleType,
        timeLocal: ew.timeLocal,
        weeklyDay: ew.weeklyDay,
        cli: ew.cli,
        model: ew.model,
        effort: ew.effort,
      };
      const saved: unknown = await api.saveSettings(payload);
      const merged = mergeSchedulerSettings(saved);
      setForm(merged);
      setSavedFormSnapshot(JSON.stringify(merged));
      const fresh: unknown = await api.getStatus();
      const parsedFresh = parseSchedulerStatus(fresh);
      if (parsedFresh) setStatus(parsedFresh);
      setNotice("定时流水线配置已保存。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [form]);

  const handleRun = useCallback(
    async ({
      dryRun,
      scope,
      symbols,
      pipelines,
      smartSkip = true,
      maxConcurrency,
      switchToLogs = false,
    }: {
      dryRun: boolean;
      scope: SchedulerScopeConfig;
      symbols?: string[];
      pipelines: SchedulerPipelineName[];
      smartSkip?: boolean;
      maxConcurrency?: number;
      switchToLogs?: boolean;
    }) => {
      const api = window.electronAPI?.scheduler;
      if (!api) return;
      setActionBusy(true);
      setErrorMsg(null);
      setNotice(null);
      setLastDetectedDue(null);
      setLastDetectedUpToDate(null);
      if (switchToLogs) {
        skipNextTabFetchRef.current = true;
        handleTabChange("logs");
      }
      try {
        const rawResult: unknown = await api.runNow({
          dryRun,
          scope,
          symbols,
          pipelines,
          smartSkip,
          maxConcurrency,
        });
        if (!mountedRef.current) return;
        if (!isRecordObj(rawResult)) {
          setErrorMsg("调度器返回了无效的运行响应。");
          return;
        }
        if (rawResult.ok !== true) {
          const errText =
            typeof rawResult.error === "string" && rawResult.error ? rawResult.error : "触发失败";
          setErrorMsg(errText);
        } else {
          const rec = parseSchedulerRunRecord(rawResult.record);
          if (rec) {
            const drafts = rec.cascadedDraftSymbols ?? [];
            const skippedUpToDate = rec.upToDateSymbols ?? [];
            setLastDetectedDue(rec.dueSymbols);
            setLastDetectedUpToDate(skippedUpToDate);
            selectedLogRunIdRef.current = rec.runId;
            setSelectedLogRunId(rec.runId);
            void fetchLogsForRun(rec.runId, { merge: true });
            setNotice(
              dryRun
                ? rec.dueSymbols.length > 0
                  ? `Dry Run 完成：命中 ${rec.dueSymbols.length} 只待更新 (${rec.dueSymbols.join(", ")})` +
                    (skippedUpToDate.length > 0 ? ` · 智能跳过 ${skippedUpToDate.join(", ")}` : "")
                  : skippedUpToDate.length > 0
                    ? `Dry Run 完成：全部 ${skippedUpToDate.length} 只已有最新数据 (${skippedUpToDate.join(", ")})`
                    : "Dry Run 完成：所选范围内标的均为最新。"
                : `执行完成（${formatRunStatusLabel(rec.status)}）：完成 ${rec.completedSymbols.length} 只` +
                    (skippedUpToDate.length > 0 ? ` · 智能跳过 ${skippedUpToDate.length} 只` : "") +
                    (drafts.length > 0 ? ` · 新草稿 ${drafts.join(", ")}` : ""),
            );
          }
          const fresh: unknown = await api.getStatus();
          if (!mountedRef.current) return;
          const parsedFresh = parseSchedulerStatus(fresh);
          if (parsedFresh) setStatus(parsedFresh);
          void revalidateRef.current();
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) {
          setActionBusy(false);
        }
      }
    },
    [fetchLogsForRun, handleTabChange],
  );

  const handleRunTrack = useCallback(
    (pipeline: SchedulerPipelineName) => {
      void handleRun({
        dryRun: false,
        scope: form.scope,
        pipelines: [pipeline],
        smartSkip: true,
        maxConcurrency: form.maxConcurrency,
        switchToLogs: true,
      });
    },
    [form.maxConcurrency, form.scope, handleRun],
  );

  const handleOpenLogsForRun = useCallback(
    (runId?: string) => {
      const targetId = runId ?? selectedLogRunIdRef.current;
      if (runId) {
        selectedLogRunIdRef.current = runId;
        setSelectedLogRunId(runId);
      }
      if (activeTab === "logs") {
        void fetchLogsForRun(targetId, { merge: true });
      } else {
        handleTabChange("logs");
      }
    },
    [activeTab, fetchLogsForRun, handleTabChange],
  );

  const handleStop = useCallback(async () => {
    const api = window.electronAPI?.scheduler;
    if (!api) return;
    setErrorMsg(null);
    try {
      await api.stopRun();
      setNotice("已发送停止信号，等待当前步骤退出。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleDraftMutated = useCallback(() => {
    void revalidateRef.current();
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(form) !== savedFormSnapshot,
    [form, savedFormSnapshot],
  );

  const anyScheduleEnabled =
    form.pipelines.earnings_watch.enabled ||
    form.pipelines.analyst_benchmark.enabled ||
    form.pipelines.narrative_pulse.enabled;

  const isRunning = Boolean(status?.running);
  const activeRun = status?.activeRun ?? null;

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <header className="app-header">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex size-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30">
              <ScheduleIcon size={18} />
            </div>
            <div className="min-w-0 flex items-center gap-3">
              <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Schedule
              </h1>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    isRunning
                      ? "bg-amber-500 animate-pulse"
                      : anyScheduleEnabled
                        ? "bg-emerald-500"
                        : "bg-slate-400",
                  )}
                />
                <span>
                  {isRunning
                    ? `运行中${activeRun?.currentSymbol ? ` · ${activeRun.currentSymbol}` : ""}`
                    : anyScheduleEnabled
                      ? "定时已开启"
                      : "定时已暂停"}
                </span>
              </span>
            </div>
          </div>

          {isRunning && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleStop()}
              className="border-rose-500/50 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
            >
              停止运行
            </Button>
          )}
        </header>

        {/* Sub-header 4-Tab navigation */}
        <div
          className="border-b px-6 py-2.5 shrink-0"
          style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
        >
          <div className="mx-auto w-full max-w-5xl px-2">
            <Tabs value={activeTab} onValueChange={handleTabChange}>
              <TabsList>
                <TabsTrigger value="run">执行与记录</TabsTrigger>
                <TabsTrigger value="logs" className="gap-1.5">
                  <span>运行日志</span>
                  {isRunning && (
                    <span className="size-1.5 rounded-full bg-amber-500 animate-pulse" />
                  )}
                </TabsTrigger>
                <TabsTrigger value="drafts" className="gap-1.5">
                  <span>待发布草稿</span>
                  {pendingDrafts.length > 0 && (
                    <span className="rounded-full bg-amber-500/20 px-1.5 py-0.2 font-mono tabular-nums text-[10px] text-amber-800 dark:text-amber-200">
                      {pendingDrafts.length}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger value="config" className="gap-1.5">
                  <span>定时策略</span>
                  {isDirty && <span className="size-1.5 rounded-full bg-amber-500" />}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>

        {/* Constrained breathable canvas */}
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-5xl px-8 py-7 space-y-6">
            {notice && (
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-800 dark:text-cyan-200 flex items-center justify-between gap-3">
                <span>{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="text-cyan-700/70 hover:text-cyan-900 dark:text-cyan-300/70 dark:hover:text-cyan-100"
                >
                  关闭
                </button>
              </div>
            )}
            {errorMsg && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                <span>{errorMsg}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {needsMainRestart && bridgeAvailable && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const relaunch = window.electronAPI?.relaunchApp;
                        if (!relaunch) return;
                        void relaunch().catch((err) => {
                          setErrorMsg(err instanceof Error ? err.message : String(err));
                        });
                      }}
                      className="h-7 px-2.5 text-xs border-rose-500/40 text-rose-700 hover:bg-rose-500/10 dark:text-rose-200"
                    >
                      重启桌面端
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setNeedsMainRestart(false);
                    }}
                    className="text-rose-600/70 hover:text-rose-900 dark:text-rose-300/70 dark:hover:text-rose-100"
                  >
                    关闭
                  </button>
                </div>
              </div>
            )}

            {activeTab === "run" && (
              <>
                {pendingDrafts.length > 0 && (
                  <div className="rounded-xl border border-amber-400/50 bg-amber-50/70 dark:border-amber-500/40 dark:bg-amber-950/25 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-amber-900 dark:text-amber-200">
                      有 <span className="font-mono font-semibold">{pendingDrafts.length}</span>{" "}
                      份待批准发布草稿（
                      {pendingDrafts
                        .slice(0, 4)
                        .map((d) => d.symbol)
                        .join(", ")}
                      {pendingDrafts.length > 4 ? " 等" : ""}）
                    </span>
                    <button
                      type="button"
                      onClick={() => handleTabChange("drafts")}
                      className="font-medium text-amber-800 hover:underline dark:text-amber-200"
                    >
                      前往批量审阅 →
                    </button>
                  </div>
                )}

                <ManualTriggerPanel
                  key={initialSymbol ?? "default"}
                  starred={starred}
                  allSymbols={allSymbols}
                  groups={groups}
                  knownSymbols={knownSymbols}
                  initialSymbol={initialSymbol}
                  maxSymbolsPerRun={form.maxSymbolsPerRun}
                  defaultMaxConcurrency={form.maxConcurrency}
                  bridgeAvailable={bridgeAvailable}
                  running={isRunning}
                  activeRun={activeRun}
                  busy={actionBusy}
                  lastDetectedDue={lastDetectedDue}
                  lastDetectedUpToDate={lastDetectedUpToDate}
                  latestRun={status?.recentRuns?.[0] ?? null}
                  runLogEntries={
                    activeRun
                      ? activeRunLogEntries.filter((entry) => entry.runId === activeRun.runId)
                      : []
                  }
                  draft={manualDraft}
                  onDraftChange={setManualDraft}
                  onRun={(opts) => void handleRun(opts)}
                  onStop={() => void handleStop()}
                  onOpenLogs={(runId) => handleOpenLogsForRun(runId ?? activeRun?.runId)}
                />

                <RecentRunsCard
                  runs={status?.recentRuns ?? []}
                  onOpenLogs={(runId) => handleOpenLogsForRun(runId)}
                />
              </>
            )}

            {activeTab === "logs" && (
              <RunLogsPanel
                runs={status?.recentRuns ?? []}
                activeRun={activeRun}
                selectedRunId={selectedLogRunId}
                entries={logEntries}
                loading={logsLoading}
                bridgeAvailable={bridgeAvailable}
                onSelectRun={(runId) => {
                  selectedLogRunIdRef.current = runId;
                  setSelectedLogRunId(runId);
                  void fetchLogsForRun(runId);
                }}
                onRefresh={() => void fetchLogsForRun(selectedLogRunId)}
                onStop={() => void handleStop()}
              />
            )}

            {activeTab === "drafts" && (
              <PendingDraftsCard pendingDrafts={pendingDrafts} onMutated={handleDraftMutated} />
            )}

            {activeTab === "config" && (
              <PipelineConfigPanel
                form={form}
                groups={groups}
                knownSymbols={knownSymbols}
                bridgeAvailable={bridgeAvailable}
                saving={saving}
                isDirty={isDirty}
                running={isRunning}
                busy={actionBusy}
                activeRunPhase={activeRun?.phase ?? null}
                onRunTrack={handleRunTrack}
                onChange={setForm}
                onSave={() => void handleSave()}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
