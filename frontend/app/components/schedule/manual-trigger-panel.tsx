import { Fragment, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Button } from "~/components/ui/button";
import { Select } from "~/components/ui/select";
import { cn } from "~/lib/utils";
import {
  ALL_PIPELINES,
  MAX_CONCURRENCY_OPTIONS,
  PIPELINE_LABEL_MAP,
  type ManualTriggerDraft,
  deriveFallbackActiveRunBoard,
  formatScopeBadge,
  parseMaxConcurrency,
  sanitizeSymbolInput,
} from "./constants";
import { PipelineProgressBoard } from "./pipeline-progress-board";
import { SymbolPicker } from "./symbol-picker";

export interface WatchlistGroupSummary {
  name: string;
  symbols: string[];
}

export function ManualTriggerPanel({
  starred,
  allSymbols,
  groups,
  knownSymbols,
  initialSymbol,
  maxSymbolsPerRun,
  defaultMaxConcurrency,
  bridgeAvailable,
  running,
  activeRun,
  busy,
  lastDetectedDue,
  lastDetectedUpToDate = null,
  latestRun = null,
  runLogEntries = [],
  draft,
  onDraftChange,
  onRun,
  onStop,
  onOpenLogs,
}: {
  starred: string[];
  allSymbols: string[];
  groups: WatchlistGroupSummary[];
  knownSymbols: string[];
  initialSymbol: string | null;
  maxSymbolsPerRun: number;
  defaultMaxConcurrency: number;
  bridgeAvailable: boolean;
  running: boolean;
  activeRun: SchedulerActiveRun | null;
  busy: boolean;
  lastDetectedDue: string[] | null;
  lastDetectedUpToDate?: string[] | null;
  latestRun?: SchedulerRunRecord | null;
  runLogEntries?: SchedulerLogEntry[];
  draft?: ManualTriggerDraft;
  onDraftChange?: Dispatch<SetStateAction<ManualTriggerDraft>>;
  onRun: (opts: {
    dryRun: boolean;
    scope: SchedulerScopeConfig;
    symbols?: string[];
    pipelines: SchedulerPipelineName[];
    smartSkip: boolean;
    maxConcurrency: number;
  }) => void;
  onStop: () => void;
  onOpenLogs?: (runId?: string) => void;
}) {
  const [internalDraft, setInternalDraft] = useState<ManualTriggerDraft>(() => ({
    scopeType: initialSymbol ? "symbol" : "starred",
    selectedGroup: groups[0]?.name ?? "",
    symbolInput: initialSymbol ?? "",
    selectedPipelines: ALL_PIPELINES,
    smartSkip: true,
    overrideMaxConcurrency: null,
  }));
  const currentDraft = draft ?? internalDraft;
  const updateDraft = onDraftChange ?? setInternalDraft;
  const {
    scopeType,
    selectedGroup,
    symbolInput,
    selectedPipelines,
    smartSkip,
    overrideMaxConcurrency,
  } = currentDraft;
  const maxConcurrency = overrideMaxConcurrency ?? defaultMaxConcurrency;
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);

  const effectiveGroup = useMemo(() => {
    if (groups.some((g) => g.name === selectedGroup)) return selectedGroup;
    return groups[0]?.name ?? "";
  }, [groups, selectedGroup]);

  const resolvedPreview = useMemo(() => {
    if (scopeType === "starred") {
      return {
        symbols: starred,
        scope: { type: "starred" as const, groupName: "", symbol: "" },
        error: starred.length === 0 ? "当前没有星标标的，请先在 Screener 标星。" : null,
      };
    }
    if (scopeType === "all") {
      return {
        symbols: allSymbols,
        scope: { type: "all" as const, groupName: "", symbol: "" },
        error: allSymbols.length === 0 ? "当前自选列表与星标列表均为空。" : null,
      };
    }
    if (scopeType === "group") {
      const grp = groups.find((g) => g.name === effectiveGroup);
      const syms = grp?.symbols ?? [];
      return {
        symbols: syms,
        scope: { type: "group" as const, groupName: effectiveGroup, symbol: "" },
        error: !grp
          ? "请先选择一个自选分组。"
          : syms.length === 0
            ? `分组「${grp.name}」暂无标的。`
            : null,
      };
    }
    const clean = sanitizeSymbolInput(symbolInput);
    return {
      symbols: clean ? [clean] : [],
      scope: { type: "symbol" as const, groupName: "", symbol: clean },
      error: clean ? null : "请输入 1–12 位有效的美股或 ETF 代码。",
    };
  }, [allSymbols, effectiveGroup, groups, scopeType, starred, symbolInput]);

  function togglePipeline(pipe: SchedulerPipelineName) {
    updateDraft((prev) => ({
      ...prev,
      selectedPipelines: prev.selectedPipelines.includes(pipe)
        ? prev.selectedPipelines.filter((p) => p !== pipe)
        : ALL_PIPELINES.filter((p) => prev.selectedPipelines.includes(p) || p === pipe),
    }));
  }

  const boardData = useMemo<{
    mode: "live" | "recent";
    runId: string;
    phase?: string;
    status?: string;
    dryRun: boolean;
    pipelines: SchedulerPipelineName[];
    symbolStates: SchedulerSymbolPipelineStates;
  } | null>(() => {
    if (activeRun) {
      if (
        activeRun.symbolPipelineStates &&
        Object.keys(activeRun.symbolPipelineStates).length > 0
      ) {
        const pipelines =
          activeRun.pipelines && activeRun.pipelines.length > 0
            ? activeRun.pipelines
            : selectedPipelines;
        return {
          mode: "live",
          runId: activeRun.runId,
          phase: activeRun.phase,
          dryRun: activeRun.dryRun,
          pipelines,
          symbolStates: activeRun.symbolPipelineStates,
        };
      }
      const derived = deriveFallbackActiveRunBoard({
        activeRun,
        logEntries: runLogEntries,
        starred,
        allSymbols,
        groups,
        selectedPipelines,
      });
      if (derived) {
        return {
          mode: "live",
          runId: activeRun.runId,
          phase: activeRun.phase,
          dryRun: activeRun.dryRun,
          pipelines: derived.pipelines,
          symbolStates: derived.symbolStates,
        };
      }
      return null;
    }
    if (latestRun?.symbolPipelineStates && dismissedRunId !== latestRun.runId) {
      let pipelines: SchedulerPipelineName[];
      if (latestRun.pipelines && latestRun.pipelines.length > 0) {
        pipelines = latestRun.pipelines;
      } else {
        const inferred = new Set<SchedulerPipelineName>();
        for (const steps of Object.values(latestRun.symbolPipelineStates)) {
          if (!steps) continue;
          for (const p of ALL_PIPELINES) {
            if (steps[p]) inferred.add(p);
          }
        }
        pipelines =
          inferred.size > 0
            ? ALL_PIPELINES.filter((p) => inferred.has(p))
            : (["earnings_watch"] as SchedulerPipelineName[]);
      }
      return {
        mode: "recent",
        runId: latestRun.runId,
        status: latestRun.status,
        dryRun: latestRun.dryRun,
        pipelines,
        symbolStates: latestRun.symbolPipelineStates,
      };
    }
    return null;
  }, [
    activeRun,
    allSymbols,
    dismissedRunId,
    groups,
    latestRun,
    runLogEntries,
    selectedPipelines,
    starred,
  ]);

  const stageLiveStates = useMemo(() => {
    const out: Partial<
      Record<
        SchedulerPipelineName,
        { state: "running" | "completed" | "failed" | "skipped" | "idle"; runningSyms: string[] }
      >
    > = {};
    if (!activeRun || !boardData || boardData.mode !== "live") return out;
    const rows = Object.entries(boardData.symbolStates);
    for (const pipe of ALL_PIPELINES) {
      if (!boardData.pipelines.includes(pipe)) {
        out[pipe] = { state: "idle", runningSyms: [] };
        continue;
      }
      const runningSyms: string[] = [];
      let completedCount = 0;
      let skippedCount = 0;
      let failedCount = 0;
      let totalActiveCells = 0;
      for (const [sym, steps] of rows) {
        const st = steps?.[pipe];
        if (!st) continue;
        totalActiveCells += 1;
        if (st === "running") runningSyms.push(sym);
        else if (st === "completed") completedCount += 1;
        else if (st === "skipped") skippedCount += 1;
        else if (st === "failed") failedCount += 1;
      }
      if (runningSyms.length > 0) {
        out[pipe] = { state: "running", runningSyms };
      } else if (failedCount > 0) {
        out[pipe] = { state: "failed", runningSyms: [] };
      } else if (completedCount > 0 && completedCount + skippedCount === totalActiveCells) {
        out[pipe] = { state: "completed", runningSyms: [] };
      } else if (totalActiveCells > 0 && skippedCount === totalActiveCells) {
        out[pipe] = { state: "skipped", runningSyms: [] };
      } else {
        out[pipe] = { state: "idle", runningSyms: [] };
      }
    }
    return out;
  }, [activeRun, boardData]);

  const canTrigger =
    bridgeAvailable &&
    !running &&
    !busy &&
    resolvedPreview.symbols.length > 0 &&
    selectedPipelines.length > 0;

  const previewLimit = 8;
  const shownSymbols = resolvedPreview.symbols.slice(0, previewLimit);
  const extraCount = Math.max(0, resolvedPreview.symbols.length - previewLimit);
  const exceedsMax = resolvedPreview.symbols.length > maxSymbolsPerRun;

  return (
    <section
      className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
      style={{ borderColor: "var(--shell-border)" }}
    >
      {/* Row 1: Scope */}
      <div className="px-6 py-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">执行范围</span>
          {!bridgeAvailable && (
            <span className="text-[11px] text-slate-400">纯浏览器预览模式 · 仅桌面端可执行</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="选择执行范围"
            className="inline-flex flex-wrap rounded-xl bg-slate-100/90 dark:bg-slate-800/70 p-1 gap-0.5"
          >
            {(
              [
                { type: "starred", label: `星标 (${starred.length})` },
                { type: "all", label: `全部 (${allSymbols.length})` },
                { type: "group", label: `分组 (${groups.length})` },
                { type: "symbol", label: "单标的" },
              ] as const
            ).map((opt) => {
              const active = scopeType === opt.type;
              return (
                <button
                  key={opt.type}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    updateDraft((prev) => ({
                      ...prev,
                      scopeType: opt.type,
                      ...(opt.type === "symbol" &&
                      !prev.symbolInput.trim() &&
                      knownSymbols.length > 0
                        ? { symbolInput: knownSymbols[0] }
                        : {}),
                    }));
                  }}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-cyan-300"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {scopeType === "group" && (
            <Select
              aria-label="选择执行分组"
              value={effectiveGroup}
              onChange={(e) => updateDraft((prev) => ({ ...prev, selectedGroup: e.target.value }))}
              className="h-8 w-52 text-xs"
            >
              {groups.length === 0 ? (
                <option value="">暂无自定义分组</option>
              ) : (
                groups.map((g) => (
                  <option key={g.name} value={g.name}>
                    {g.name} ({g.symbols.length})
                  </option>
                ))
              )}
            </Select>
          )}

          {scopeType === "symbol" && (
            <SymbolPicker
              ariaLabel="输入单个标的代码"
              value={symbolInput}
              knownSymbols={knownSymbols}
              onChange={(nextSym) => updateDraft((prev) => ({ ...prev, symbolInput: nextSym }))}
              className="w-44"
            />
          )}
        </div>

        <div className="text-xs leading-relaxed">
          {resolvedPreview.error ? (
            <span className="text-amber-600 dark:text-amber-400">{resolvedPreview.error}</span>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                将检测 {resolvedPreview.symbols.length} 只 · {shownSymbols.join(", ")}
                {extraCount > 0 ? ` +${extraCount} 只` : ""}
              </span>
              {exceedsMax && (
                <span className="text-amber-600 dark:text-amber-400">
                  · 单次上限 {maxSymbolsPerRun} 只，超额部分将顺延
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Pipeline tracks */}
      <div className="px-6 py-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            流水线轨道
          </span>
          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => updateDraft((prev) => ({ ...prev, selectedPipelines: ALL_PIPELINES }))}
              className="hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors"
            >
              全选
            </button>
            <button
              type="button"
              onClick={() =>
                updateDraft((prev) => ({ ...prev, selectedPipelines: ["earnings_watch"] }))
              }
              className="hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors"
            >
              仅财报
            </button>
            <button
              type="button"
              onClick={() =>
                updateDraft((prev) => ({ ...prev, selectedPipelines: ["narrative_pulse"] }))
              }
              className="hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors"
            >
              仅叙事
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {ALL_PIPELINES.map((pipe, idx) => {
            const active = selectedPipelines.includes(pipe);
            const liveInfo = stageLiveStates[pipe];
            const liveState = liveInfo?.state ?? "idle";
            const nextPipe = ALL_PIPELINES[idx + 1];
            const nextActive = nextPipe ? selectedPipelines.includes(nextPipe) : false;
            const nextLive = nextPipe ? (stageLiveStates[nextPipe]?.state ?? "idle") : "idle";
            const pillStyle =
              liveState === "running"
                ? "border-cyan-500/80 bg-cyan-500/15 text-cyan-800 dark:border-cyan-400/75 dark:bg-cyan-500/20 dark:text-cyan-100 ring-2 ring-cyan-500/25 shadow-[0_0_14px_rgba(6,182,212,0.3)]"
                : liveState === "completed"
                  ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/50 dark:bg-emerald-500/15 dark:text-emerald-200"
                  : liveState === "failed"
                    ? "border-rose-500/60 bg-rose-500/12 text-rose-800 dark:border-rose-400/50 dark:bg-rose-500/15 dark:text-rose-200"
                    : liveState === "skipped"
                      ? "border-dashed border-slate-300/80 bg-slate-50/70 text-slate-400 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-500"
                      : active
                        ? "border-cyan-500/50 bg-cyan-50/70 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-200"
                        : "border-slate-200/80 text-slate-500 hover:text-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200";
            return (
              <Fragment key={pipe}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => togglePipeline(pipe)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all duration-200 cursor-pointer",
                    pillStyle,
                  )}
                >
                  {liveState === "running" ? (
                    <span className="relative flex size-2 shrink-0">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                      <span className="relative inline-flex size-2 rounded-full bg-cyan-500" />
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "size-1.5 rounded-full transition-colors",
                        liveState === "completed"
                          ? "bg-emerald-500"
                          : liveState === "failed"
                            ? "bg-rose-500"
                            : active
                              ? "bg-cyan-500"
                              : "bg-slate-300 dark:bg-slate-600",
                      )}
                    />
                  )}
                  <span>{PIPELINE_LABEL_MAP[pipe]}</span>
                  {liveState === "running" && liveInfo && liveInfo.runningSyms.length > 0 && (
                    <span className="font-mono tabular-nums text-[10px] rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-800 dark:text-cyan-200">
                      {liveInfo.runningSyms.slice(0, 2).join(",")}
                      {liveInfo.runningSyms.length > 2
                        ? ` +${liveInfo.runningSyms.length - 2}`
                        : ""}
                    </span>
                  )}
                  {liveState === "completed" && (
                    <span className="text-[10px] font-semibold leading-none">✓</span>
                  )}
                  {liveState === "failed" && (
                    <span className="text-[10px] font-semibold leading-none">✕</span>
                  )}
                </button>
                {idx < ALL_PIPELINES.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "hidden sm:inline-block h-[2px] w-4 rounded-full transition-colors duration-300",
                      liveState === "completed" && nextLive === "running"
                        ? "bg-gradient-to-r from-emerald-500 to-cyan-400"
                        : liveState === "completed" &&
                            (nextLive === "completed" || nextLive === "skipped")
                          ? "bg-emerald-500/70"
                          : liveState === "running"
                            ? "bg-cyan-400/70"
                            : active && nextActive
                              ? "bg-cyan-500/35"
                              : "bg-slate-200/80 dark:bg-slate-800",
                    )}
                  />
                )}
              </Fragment>
            );
          })}
          {selectedPipelines.length === 0 && (
            <span className="text-xs text-rose-600 dark:text-rose-400">至少选择一条轨道</span>
          )}
        </div>

        {boardData && (
          <PipelineProgressBoard
            mode={boardData.mode}
            runId={boardData.runId}
            phase={boardData.phase}
            status={boardData.status}
            dryRun={boardData.dryRun}
            pipelines={boardData.pipelines}
            symbolStates={boardData.symbolStates}
            onOpenLogs={onOpenLogs ? () => onOpenLogs(boardData.runId) : undefined}
            onDismiss={
              boardData.mode === "recent" ? () => setDismissedRunId(boardData.runId) : undefined
            }
          />
        )}
      </div>

      {/* Row 3: Action Footer */}
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-950/30">
        <div className="text-xs text-slate-500 dark:text-slate-400 min-w-0 flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={smartSkip}
              disabled={running || busy}
              onChange={(e) => updateDraft((prev) => ({ ...prev, smartSkip: e.target.checked }))}
              className="size-3.5 rounded accent-cyan-500"
            />
            <span>智能跳过已有最新数据</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
            <span>并行 Agent 数</span>
            <Select
              aria-label="并行 Agent 数"
              value={String(maxConcurrency)}
              disabled={running || busy}
              onChange={(e) => {
                const parsed = parseMaxConcurrency(e.target.value);
                if (parsed !== null) {
                  updateDraft((prev) => ({ ...prev, overrideMaxConcurrency: parsed }));
                }
              }}
              className="h-7 w-28 font-mono tabular-nums text-[11px]"
            >
              {MAX_CONCURRENCY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </label>

          {activeRun ? (
            <span className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-300 font-medium">
              <span className="size-2 rounded-full bg-amber-500 animate-pulse" />
              <span>
                执行中 · {activeRun.phase}
                {activeRun.currentSymbol ? ` (${activeRun.currentSymbol})` : ""} ·{" "}
                {formatScopeBadge(activeRun.scope)} ·{" "}
                <span className="font-mono tabular-nums">
                  {activeRun.processedCount}/{activeRun.totalDue}
                </span>
              </span>
            </span>
          ) : lastDetectedDue !== null ? (
            <span>
              {lastDetectedDue.length > 0
                ? `上次检测命中 ${lastDetectedDue.length} 只待更新：${lastDetectedDue.join(", ")}`
                : "上次检测范围内全部标的均为最新状态"}
              {lastDetectedUpToDate && lastDetectedUpToDate.length > 0
                ? ` · 已跳过 ${lastDetectedUpToDate.length} 只 (${lastDetectedUpToDate.join(", ")})`
                : ""}
            </span>
          ) : (
            <span>逻辑推演结果仅保存为草稿，需审阅批准后才会发布。</span>
          )}

          {onOpenLogs && (running || lastDetectedDue !== null) && (
            <button
              type="button"
              onClick={() => onOpenLogs(activeRun?.runId)}
              className="font-medium text-cyan-700 hover:underline dark:text-cyan-300"
            >
              查看日志 →
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canTrigger}
            onClick={() =>
              onRun({
                dryRun: true,
                scope: resolvedPreview.scope,
                symbols: resolvedPreview.symbols,
                pipelines: selectedPipelines,
                smartSkip,
                maxConcurrency,
              })
            }
          >
            仅检测 (Dry Run)
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canTrigger}
            onClick={() =>
              onRun({
                dryRun: false,
                scope: resolvedPreview.scope,
                symbols: resolvedPreview.symbols,
                pipelines: selectedPipelines,
                smartSkip,
                maxConcurrency,
              })
            }
          >
            {running || busy ? "执行中..." : "立即执行"}
          </Button>
          {running && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onStop}
              className="border-rose-500/50 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
            >
              停止
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
