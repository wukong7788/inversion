import { useEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";

export type AgentStepStatus = "pending" | "in_progress" | "done" | "skipped" | "failed";

export interface AgentStepItem {
  title: string;
  status: AgentStepStatus;
}

const VALID_STEP_STATUSES = new Set<AgentStepStatus>([
  "pending",
  "in_progress",
  "done",
  "skipped",
  "failed",
]);

/**
 * Runtime-validates `update_steps` tool call arguments into normalized step items.
 */
export function parseStepChecklistArgs(args: unknown): AgentStepItem[] | null {
  if (!args || typeof args !== "object") return null;
  const rawSteps = (args as Record<string, unknown>).steps;
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) return null;

  const parsed: AgentStepItem[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const rawStatus = typeof rec.status === "string" ? rec.status.trim() : "pending";
    if (!title) continue;
    const status: AgentStepStatus = VALID_STEP_STATUSES.has(rawStatus as AgentStepStatus)
      ? (rawStatus as AgentStepStatus)
      : "pending";
    parsed.push({ title, status });
  }
  return parsed.length > 0 ? parsed : null;
}

/**
 * Runtime-validates `update_focus` tool call arguments into a non-empty focus phrase.
 */
export function parseFocusArgs(args: unknown): string | null {
  if (!args || typeof args !== "object") return null;
  const rawFocus = (args as Record<string, unknown>).focus;
  if (typeof rawFocus !== "string") return null;
  const trimmed = rawFocus.trim();
  return trimmed.length > 0 ? trimmed : null;
}

interface StepProgressCardProps {
  steps?: AgentStepItem[];
  focus?: string;
  isTurnRunning?: boolean;
}

function renderStatusIcon(status: AgentStepStatus, isTurnRunning: boolean) {
  switch (status) {
    case "done":
      return (
        <span className="text-emerald-600 dark:text-emerald-400 font-bold" aria-hidden="true">
          ✓
        </span>
      );
    case "in_progress":
      return (
        <span
          className={cn("text-cyan-500 font-bold", isTurnRunning && "animate-pulse")}
          aria-hidden="true"
        >
          ●
        </span>
      );
    case "failed":
      return (
        <span className="text-rose-500 font-bold" aria-hidden="true">
          ✕
        </span>
      );
    case "skipped":
      return (
        <span className="text-slate-400 dark:text-slate-500" aria-hidden="true">
          –
        </span>
      );
    default:
      return (
        <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
          ○
        </span>
      );
  }
}

/**
 * Displays the agent's live `update_steps` progress checklist and `update_focus` phrase,
 * auto-collapsing once all steps complete or the turn ends.
 */
export function StepProgressCard({ steps, focus, isTurnRunning = false }: StepProgressCardProps) {
  const hasSteps = Boolean(steps && steps.length > 0);
  const doneCount = steps?.filter((s) => s.status === "done").length ?? 0;
  const failedCount = steps?.filter((s) => s.status === "failed").length ?? 0;
  const skippedCount = steps?.filter((s) => s.status === "skipped").length ?? 0;
  const totalCount = steps?.length ?? 0;
  const allFinished = hasSteps && doneCount + failedCount + skippedCount === totalCount;
  const activeStep = steps?.find((s) => s.status === "in_progress");

  const isEffectivelyFinished = !isTurnRunning || allFinished;
  const defaultExpanded = !isEffectivelyFinished;
  const [manualExpanded, setManualExpanded] = useState<boolean | null>(null);
  const wasFinishedRef = useRef(isEffectivelyFinished);

  useEffect(() => {
    if (!wasFinishedRef.current && isEffectivelyFinished) {
      setManualExpanded(null);
    }
    wasFinishedRef.current = isEffectivelyFinished;
  }, [isEffectivelyFinished]);

  const expanded = manualExpanded ?? defaultExpanded;

  if (!hasSteps) {
    if (!focus || !isTurnRunning) return null;
    return (
      <div
        data-testid="step-progress-focus"
        className="mx-auto w-full max-w-4xl flex items-center gap-2 py-0.5 text-xs text-cyan-700 dark:text-cyan-300"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-cyan-500 animate-pulse shrink-0" />
        <span className="truncate">{focus}</span>
      </div>
    );
  }

  return (
    <div
      data-testid="step-progress-card"
      className="mx-auto w-full max-w-4xl rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-950/45 px-3.5 py-2 text-xs shadow-xs"
    >
      <button
        type="button"
        onClick={() => setManualExpanded(!expanded)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isTurnRunning && !allFinished ? (
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-500 animate-pulse shrink-0" />
          ) : failedCount > 0 ? (
            <span className="text-rose-500 font-bold shrink-0">✕</span>
          ) : (
            <span className="text-emerald-600 dark:text-emerald-400 font-bold shrink-0">✓</span>
          )}
          <span className="font-medium text-slate-700 dark:text-slate-200 shrink-0 tabular-nums">
            任务进度 ({doneCount}/{totalCount})
          </span>
          {failedCount > 0 ? (
            <span className="text-rose-600 dark:text-rose-400 shrink-0">· {failedCount} 失败</span>
          ) : null}
          {!expanded && (focus || activeStep?.title) ? (
            <span className="truncate text-slate-500 dark:text-slate-400">
              · {focus || activeStep?.title}
            </span>
          ) : null}
        </div>
        <span className="text-[11px] text-slate-400 shrink-0">{expanded ? "⌄" : "›"}</span>
      </button>

      {expanded && steps ? (
        <ul className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/60 space-y-1">
          {steps.map((step, idx) => (
            <li
              key={`${idx}-${step.title}`}
              className={cn(
                "flex items-center gap-2 leading-snug",
                step.status === "done"
                  ? "text-slate-500 dark:text-slate-400"
                  : step.status === "in_progress"
                    ? "text-slate-900 dark:text-slate-100 font-medium"
                    : step.status === "failed"
                      ? "text-rose-600 dark:text-rose-400"
                      : "text-slate-400 dark:text-slate-500",
              )}
            >
              <span className="w-3.5 text-center shrink-0 font-mono text-[11px]">
                {renderStatusIcon(step.status, isTurnRunning)}
              </span>
              <span className={cn(step.status === "skipped" && "line-through")}>{step.title}</span>
            </li>
          ))}
          {isTurnRunning && focus ? (
            <li className="pt-1 text-[11px] text-cyan-700 dark:text-cyan-300 flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-500 animate-pulse shrink-0" />
              <span className="truncate">{focus}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
