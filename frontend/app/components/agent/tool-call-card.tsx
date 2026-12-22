import { useState } from "react";
import { cn } from "~/lib/utils";
import type { OptionsStrategyData, ToolResult, UIItem } from "~/types/agent";
import { parseOptionsStrategy } from "~/utils/agent-strategy-parser";
import {
  formatDurationCompact,
  formatToolDisplayName,
  summarizeToolArgsInline,
} from "~/utils/agent-tool-classification";
import { OptionsStrategyCard } from "./options-strategy-card";
import { type AgentStepItem, parseFocusArgs, parseStepChecklistArgs } from "./step-progress-card";

type ToolCardItem = Extract<UIItem, { kind: "tool_card" }>;

export type GroupedChatEntry =
  | { kind: "single"; item: UIItem; key: string }
  | { kind: "step_progress"; steps?: AgentStepItem[]; focus?: string; key: string }
  | { kind: "tool_group"; items: ToolCardItem[]; key: string; boundaryAt?: string };

function isStepChecklistTool(item: ToolCardItem): boolean {
  return item.skillId === "update_steps" || item.actionId === "update_steps";
}

function isFocusTool(item: ToolCardItem): boolean {
  return item.skillId === "update_focus" || item.actionId === "update_focus";
}

/**
 * Collapses consecutive non-strategy tool_card items into a single foldable group,
 * extracts `update_steps` / `update_focus` progress entries, and keeps messages and
 * parsed OptionsStrategyCard outputs inline.
 */
export function groupTimelineItems(items: UIItem[]): GroupedChatEntry[] {
  const entries: GroupedChatEntry[] = [];
  let currentGroup: ToolCardItem[] = [];
  let currentProgress: { key: string; steps?: AgentStepItem[]; focus?: string } | null = null;

  const flushGroup = (boundaryAt?: string) => {
    if (currentProgress && (currentProgress.steps || currentProgress.focus)) {
      entries.push({
        kind: "step_progress",
        steps: currentProgress.steps,
        focus: currentProgress.focus,
        key: currentProgress.key,
      });
    }
    currentProgress = null;

    if (currentGroup.length === 0) return;
    entries.push({
      kind: "tool_group",
      items: currentGroup,
      key: `tool_group_${currentGroup[0].callId}`,
      boundaryAt,
    });
    currentGroup = [];
  };

  items.forEach((item, idx) => {
    if (item.kind === "tool_card") {
      if (isStepChecklistTool(item)) {
        const steps = parseStepChecklistArgs(item.args);
        if (steps) {
          currentProgress = {
            key: currentProgress?.key ?? `progress_${item.callId}`,
            steps,
            focus: currentProgress?.focus,
          };
        }
        return;
      }
      if (isFocusTool(item)) {
        const focus = parseFocusArgs(item.args);
        if (focus) {
          currentProgress = {
            key: currentProgress?.key ?? `progress_${item.callId}`,
            steps: currentProgress?.steps,
            focus,
          };
        }
        return;
      }

      const optionsData = parseOptionsStrategy(item.result?.result);
      if (optionsData) {
        flushGroup(item.createdAt);
        entries.push({ kind: "single", item, key: item.callId });
        return;
      }
      currentGroup.push(item);
      return;
    }

    const boundaryAt = item.isStreaming ? undefined : item.createdAt;
    flushGroup(boundaryAt);
    entries.push({ kind: "single", item, key: `item_${idx}_${item.createdAt}` });
  });

  flushGroup();
  return entries;
}

/**
 * Computes deduplicated actual wall-clock execution time for a group of tool calls by
 * merging `[start, end]` intervals instead of naively summing concurrent/batched waits.
 */
export function computeToolGroupDurationMs(items: ToolCardItem[], boundaryAt?: string): number {
  const boundaryMs = boundaryAt ? Date.parse(boundaryAt) : Number.NaN;
  const intervals: Array<[number, number]> = [];
  let fallbackSum = 0;

  for (const item of items) {
    if (!item.result) continue;
    const rawElapsedMs = Math.max(0, item.result.elapsedMs || 0);
    const startMs = Date.parse(item.createdAt);
    const completedMs = item.result.completedAt ? Date.parse(item.result.completedAt) : Number.NaN;

    if (Number.isFinite(completedMs) && Number.isFinite(startMs)) {
      intervals.push([startMs, Math.max(startMs, completedMs)]);
      continue;
    }

    if (Number.isFinite(startMs)) {
      let endMs = startMs + rawElapsedMs;
      if (Number.isFinite(boundaryMs) && boundaryMs >= startMs) {
        endMs = Math.min(endMs, boundaryMs);
      }
      intervals.push([startMs, Math.max(startMs, endMs)]);
      continue;
    }

    fallbackSum += rawElapsedMs;
  }

  if (intervals.length === 0) {
    return fallbackSum;
  }

  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const prev = merged[merged.length - 1];
    if (!prev || start > prev[1]) {
      merged.push([start, end]);
    } else {
      prev[1] = Math.max(prev[1], end);
    }
  }

  return merged.reduce((sum, [start, end]) => sum + Math.max(0, end - start), 0) + fallbackSum;
}

interface ToolCallCardProps {
  callId: string;
  skillId: string;
  actionId: string;
  args: unknown;
  createdAt: string;
  result?: ToolResult;
  isTurnRunning?: boolean;
  onOpenAudit?: (data: OptionsStrategyData, elapsedMs?: number, rawResult?: unknown) => void;
}

export function ToolCallCard({
  callId: _callId,
  skillId,
  actionId,
  args,
  createdAt: _createdAt,
  result,
  isTurnRunning = true,
  onOpenAudit,
}: ToolCallCardProps) {
  const [expanded, setExpanded] = useState(false);
  const isDone = result != null;
  const isSuccess = result?.status === "success";
  const isError = result?.status === "error";
  const isPendingActive = !isDone && isTurnRunning;

  // Check if result is an options strategy
  const optionsData = parseOptionsStrategy(result?.result);
  if (optionsData) {
    return (
      <div className="flex justify-start">
        <OptionsStrategyCard
          data={optionsData}
          elapsedMs={result?.elapsedMs}
          rawResult={result?.result}
          onOpenAudit={
            onOpenAudit
              ? () => onOpenAudit(optionsData, result?.elapsedMs, result?.result)
              : undefined
          }
        />
      </div>
    );
  }

  const label = formatToolDisplayName(skillId, actionId, args);
  const inlineArgs = summarizeToolArgsInline(args);

  return (
    <div className="flex flex-col items-start w-full">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="group w-full flex items-center gap-1.5 py-0.5 text-left text-xs text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors cursor-pointer"
      >
        <span
          className={cn(
            "text-[10px] font-mono shrink-0",
            isPendingActive
              ? "text-cyan-500 animate-pulse"
              : !isDone
                ? "text-amber-500"
                : isSuccess
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-rose-500",
          )}
        >
          {isPendingActive ? "●" : !isDone ? "○" : isError ? "✕" : "✓"}
        </span>
        <span className="font-mono text-[11px] text-slate-700 dark:text-slate-200 truncate">
          {label}
        </span>
        {inlineArgs && (
          <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 truncate hidden sm:inline">
            ({inlineArgs})
          </span>
        )}
        <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
          {result
            ? result.elapsedMs != null && Number.isFinite(result.elapsedMs)
              ? formatDurationCompact(result.elapsedMs)
              : "—"
            : isTurnRunning
              ? "running..."
              : "未返回"}
        </span>
        <span className="text-[11px] text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-300 shrink-0">
          {expanded ? "⌄" : "›"}
        </span>
      </button>

      {expanded && (
        <div className="mt-1 mb-1.5 w-full max-w-[92%] rounded-lg border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-[11px] font-mono space-y-2">
          <div className="text-slate-500 dark:text-slate-400">
            <div className="text-[10px] text-slate-400 mb-0.5">入参</div>
            {args && typeof args === "object" && Object.keys(args).length > 0 ? (
              <pre className="whitespace-pre-wrap break-all max-h-40 overflow-y-auto text-slate-700 dark:text-slate-300">
                {JSON.stringify(args, null, 2)}
              </pre>
            ) : (
              <span className="italic">无入参</span>
            )}
          </div>

          {result ? (
            <div
              className={cn(
                "pt-1.5 border-t border-slate-200/60 dark:border-slate-800/70",
                isSuccess
                  ? "text-emerald-700 dark:text-emerald-300"
                  : isError
                    ? "text-rose-700 dark:text-rose-300"
                    : "text-slate-500 dark:text-slate-400",
              )}
            >
              <div className="text-[10px] font-semibold mb-0.5">{result.status.toUpperCase()}</div>
              <pre className="whitespace-pre-wrap break-all max-h-64 overflow-y-auto text-slate-700 dark:text-slate-200">
                {typeof result.result === "string"
                  ? result.result
                  : JSON.stringify(result.result, null, 2)}
              </pre>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function computeGroupFallbackSpanMs(items: ToolCardItem[], boundaryAt?: string): number | null {
  const starts = items
    .map((item) => Date.parse(item.createdAt))
    .filter((ms) => Number.isFinite(ms));
  if (starts.length === 0) return null;
  const earliestStart = Math.min(...starts);
  const boundaryMs = boundaryAt ? Date.parse(boundaryAt) : Number.NaN;
  if (Number.isFinite(boundaryMs) && boundaryMs >= earliestStart) {
    return boundaryMs - earliestStart;
  }
  const latestStart = Math.max(...starts);
  return latestStart > earliestStart ? latestStart - earliestStart : null;
}

interface ToolCallGroupProps {
  items: ToolCardItem[];
  boundaryAt?: string;
  isTurnRunning?: boolean;
  onOpenAudit?: (data: OptionsStrategyData, elapsedMs?: number, rawResult?: unknown) => void;
}

export function ToolCallGroup({
  items,
  boundaryAt,
  isTurnRunning,
  onOpenAudit,
}: ToolCallGroupProps) {
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  const runningItem = [...items].reverse().find((item) => item.result == null);
  const completedCount = items.filter((item) => item.result != null).length;
  const pendingCount = items.length - completedCount;
  const errorCount = items.filter((item) => item.result?.status === "error").length;
  const totalElapsedMs = computeToolGroupDurationMs(items, boundaryAt);
  const fallbackSpanMs =
    totalElapsedMs === 0 ? computeGroupFallbackSpanMs(items, boundaryAt) : null;
  const resolvedDurationMs = totalElapsedMs > 0 ? totalElapsedMs : (fallbackSpanMs ?? 0);
  const isActivelyRunning =
    Boolean(runningItem) && !boundaryAt && (isTurnRunning !== undefined ? isTurnRunning : true);

  const uniqueToolNames = Array.from(
    new Set(items.map((item) => formatToolDisplayName(item.skillId, item.actionId, item.args))),
  );
  const namesPreview =
    uniqueToolNames.length <= 2
      ? uniqueToolNames.join("、")
      : `${uniqueToolNames.slice(0, 2).join("、")} 等 ${uniqueToolNames.length} 类`;

  const durationText =
    resolvedDurationMs > 0 || completedCount > 0 ? formatDurationCompact(resolvedDurationMs) : null;

  return (
    <div className="flex flex-col items-start gap-1 mx-auto w-full max-w-4xl py-0.5">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="group inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer max-w-full"
      >
        {isActivelyRunning && (
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-500 animate-pulse shrink-0" />
        )}
        <span className="truncate">
          {isActivelyRunning && runningItem
            ? `正在调用工具 (${completedCount}/${items.length}) · ${formatToolDisplayName(runningItem.skillId, runningItem.actionId, runningItem.args)}${durationText ? ` · 已耗时 ${durationText}` : ""}`
            : `已调用 ${items.length} 次工具（${namesPreview}）${durationText ? ` · ${durationText}` : ""}${errorCount > 0 ? ` · ${errorCount} 失败` : ""}${pendingCount > 0 ? ` · ${pendingCount} 未返回` : ""}`}
        </span>
        <span className="text-[11px] text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-300 shrink-0">
          {expanded ? "⌄" : "›"}
        </span>
      </button>

      {expanded && (
        <div className="w-full space-y-0.5 ml-1 pl-3 border-l border-slate-200/80 dark:border-slate-800/80">
          {items.map((item) => (
            <ToolCallCard
              key={item.callId}
              callId={item.callId}
              skillId={item.skillId}
              actionId={item.actionId}
              args={item.args}
              createdAt={item.createdAt}
              result={item.result}
              isTurnRunning={isActivelyRunning}
              onOpenAudit={onOpenAudit}
            />
          ))}
        </div>
      )}
    </div>
  );
}
