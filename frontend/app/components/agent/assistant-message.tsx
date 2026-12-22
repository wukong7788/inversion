import type { ReactNode } from "react";
import { MarkdownBody } from "~/components/markdown-viewer";
import { AGENT_CLI_LABELS } from "~/types/agent";
import { formatAgentEffortLabel, formatAgentModelLabel } from "~/utils/agent-model-config";
import { formatTime } from "~/utils/agent-strategy-parser";
import { MessageCopyButton } from "./message-copy-button";
import { ThinkingBlock } from "./thinking-block";

interface AssistantMessageProps {
  content: string;
  thinking?: string | null;
  createdAt: string;
  isRunning?: boolean;
  cli?: AgentCli;
  model?: string;
  modelLabel?: string;
  effort?: string;
}

export function AssistantMessage({
  content,
  thinking,
  createdAt,
  isRunning,
  cli,
  model,
  modelLabel,
  effort,
}: AssistantMessageProps) {
  const resolvedModelLabel = formatAgentModelLabel(model, modelLabel);
  const resolvedEffortLabel = formatAgentEffortLabel(effort);
  const modelEffortLabel = [
    resolvedModelLabel,
    resolvedEffortLabel ? `${resolvedEffortLabel} effort` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const metaItems: ReactNode[] = [];
  if (cli) {
    metaItems.push(<span key="cli">Reply by {AGENT_CLI_LABELS[cli]}</span>);
  }
  if (modelEffortLabel) {
    metaItems.push(
      <span key="model" className="font-mono text-slate-500 dark:text-slate-400">
        {modelEffortLabel}
      </span>,
    );
  }
  if (createdAt) {
    metaItems.push(
      <span key="time" className="font-mono tabular-nums">
        {formatTime(createdAt)}
      </span>,
    );
  }
  if (isRunning) {
    metaItems.push(
      <span key="streaming" className="text-cyan-600 dark:text-cyan-400 font-mono">
        流式输出中
      </span>,
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl flex justify-start">
      <div className="max-w-full rounded-2xl rounded-bl-md border border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-slate-950/60 px-5 py-4 text-[15px] text-slate-800 dark:text-slate-100 shadow-xs">
        {thinking ? <ThinkingBlock thinking={thinking} isRunning={isRunning} /> : null}
        <div className="min-w-0" data-quotable-role="assistant">
          {content ? (
            <>
              <MarkdownBody content={content} />
              {isRunning ? (
                <span
                  aria-hidden="true"
                  className="mt-1 inline-block h-3.5 w-1.5 align-middle rounded-xs bg-cyan-500 animate-pulse"
                />
              ) : null}
            </>
          ) : isRunning ? (
            <span className="text-xs text-slate-400 dark:text-slate-500 animate-pulse">
              正在流式生成回复...
            </span>
          ) : null}
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-4 border-t border-slate-200/50 dark:border-slate-800/50 pt-1.5">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400 dark:text-slate-500">
            {metaItems.map((item, idx) => (
              <span key={idx} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span aria-hidden="true">·</span>}
                {item}
              </span>
            ))}
          </div>
          <MessageCopyButton text={content} tone="assistant" />
        </div>
      </div>
    </div>
  );
}
