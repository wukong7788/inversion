import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AssistantMessage } from "~/components/agent/assistant-message";
import { EmptyState } from "~/components/agent/empty-state";
import { StepProgressCard } from "~/components/agent/step-progress-card";
import { ToolCallCard, ToolCallGroup, groupTimelineItems } from "~/components/agent/tool-call-card";
import { TurnNavigator, extractTimelineTurns } from "~/components/agent/turn-navigator";
import { UserMessage } from "~/components/agent/user-message";
import { AGENT_CLI_LABELS, type OptionsStrategyData, type UIItem } from "~/types/agent";

interface MessageTimelineProps {
  items: UIItem[];
  isRunning: boolean;
  hasElectron: boolean;
  cli: AgentCli;
  activeProject?: AgentProject | null;
  hasProjects?: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onStartSelection: () => void;
  onSelectHint: (hint: string) => void;
  onEditProject?: (project: AgentProject) => void;
  onOpenSystemPrompt?: () => void;
  onResendMessage: (editedText: string) => Promise<boolean>;
  onOpenAudit: (data: OptionsStrategyData, elapsedMs?: number, rawResult?: unknown) => void;
}

/**
 * Scrollable Agent Chat timeline rendering user/assistant messages, grouped tool calls,
 * streaming status placeholder, empty-state prompt suggestions, and a quick turn navigator.
 */
export function MessageTimeline({
  items,
  isRunning,
  hasElectron,
  cli,
  activeProject = null,
  hasProjects = false,
  scrollRef,
  onStartSelection,
  onSelectHint,
  onEditProject,
  onOpenSystemPrompt,
  onResendMessage,
  onOpenAudit,
}: MessageTimelineProps) {
  const timelineEntries = useMemo(() => groupTimelineItems(items), [items]);
  const turns = useMemo(() => extractTimelineTurns(timelineEntries), [timelineEntries]);
  const turnIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const turn of turns) {
      map.set(turn.entryKey, turn.index);
    }
    return map;
  }, [turns]);

  const turnRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [activeTurnIndex, setActiveTurnIndex] = useState(0);

  const scrollToBottom = useCallback(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [scrollRef]);

  useEffect(() => {
    scrollToBottom();
    setActiveTurnIndex(turns.length > 0 ? turns.length - 1 : 0);
  }, [items, scrollToBottom, turns.length]);

  const updateActiveTurnFromScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container || turns.length === 0) return;

    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 24) {
      setActiveTurnIndex(turns.length - 1);
      return;
    }

    const containerTop = container.getBoundingClientRect().top;
    const threshold = container.clientHeight * 0.35;
    let nextActive = 0;

    for (const turn of turns) {
      const node = turnRefs.current.get(turn.index);
      if (!node) continue;
      const offsetTop = node.getBoundingClientRect().top - containerTop;
      if (offsetTop <= threshold) {
        nextActive = turn.index;
      } else {
        break;
      }
    }

    setActiveTurnIndex(nextActive);
  }, [scrollRef, turns]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || turns.length < 2) return;

    let rafId: number | null = null;
    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateActiveTurnFromScroll();
      });
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      container.removeEventListener("scroll", handleScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [scrollRef, turns.length, updateActiveTurnFromScroll]);

  const handleSelectTurn = useCallback((turnIndex: number) => {
    const target = turnRefs.current.get(turnIndex);
    if (!target) return;
    setActiveTurnIndex(turnIndex);
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <div className="relative flex-1 min-h-0 flex">
      <div
        ref={scrollRef}
        onMouseDown={onStartSelection}
        className="flex-1 overflow-y-auto px-8 pr-12 pt-5 pb-8"
      >
        <div className="mx-auto w-full max-w-4xl space-y-4">
          {timelineEntries.length === 0 ? (
            <EmptyState
              cli={cli}
              activeProject={activeProject}
              hasProjects={hasProjects}
              onSelectHint={onSelectHint}
              onEditProject={onEditProject}
              onOpenSystemPrompt={onOpenSystemPrompt}
            />
          ) : (
            timelineEntries.map((entry, idx, arr) => {
              const isCurrentTurn =
                isRunning &&
                !arr
                  .slice(idx + 1)
                  .some(
                    (later) =>
                      later.kind === "single" &&
                      later.item.kind === "message" &&
                      later.item.role === "user",
                  );

              if (entry.kind === "step_progress") {
                return (
                  <StepProgressCard
                    key={entry.key}
                    steps={entry.steps}
                    focus={entry.focus}
                    isTurnRunning={isCurrentTurn}
                  />
                );
              }

              if (entry.kind === "tool_group") {
                return (
                  <ToolCallGroup
                    key={entry.key}
                    items={entry.items}
                    boundaryAt={entry.boundaryAt}
                    isTurnRunning={isCurrentTurn}
                    onOpenAudit={onOpenAudit}
                  />
                );
              }

              const item = entry.item;
              if (item.kind === "message") {
                if (item.role === "user") {
                  const turnIdx = turnIndexByKey.get(entry.key);
                  return (
                    <div
                      key={entry.key}
                      data-turn-index={turnIdx}
                      ref={(el) => {
                        if (turnIdx === undefined) return;
                        if (el) {
                          turnRefs.current.set(turnIdx, el);
                        } else {
                          turnRefs.current.delete(turnIdx);
                        }
                      }}
                    >
                      <UserMessage
                        content={item.content}
                        createdAt={item.createdAt}
                        disabled={isRunning || !hasElectron}
                        onResend={onResendMessage}
                      />
                    </div>
                  );
                }
                return (
                  <AssistantMessage
                    key={entry.key}
                    content={item.content}
                    thinking={item.thinking}
                    cli={item.cli}
                    model={item.model}
                    modelLabel={item.modelLabel}
                    effort={item.effort}
                    createdAt={item.createdAt}
                    isRunning={Boolean(item.isStreaming) || (isRunning && idx === arr.length - 1)}
                  />
                );
              }

              if (item.kind === "tool_card") {
                return (
                  <ToolCallCard
                    key={entry.key}
                    callId={item.callId}
                    skillId={item.skillId}
                    actionId={item.actionId}
                    args={item.args}
                    createdAt={item.createdAt}
                    result={item.result}
                    isTurnRunning={isRunning && idx === arr.length - 1}
                    onOpenAudit={onOpenAudit}
                  />
                );
              }

              return null;
            })
          )}
          {isRunning &&
          !items.slice(-1).some((item) => item.kind === "message" && item.role === "assistant") ? (
            <div className="flex justify-start">
              <div className="rounded-2xl rounded-bl-md border border-slate-200/70 dark:border-slate-800/70 bg-white/55 dark:bg-slate-950/45 px-4 py-3 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-cyan-500 animate-pulse" />
                <span>正在连接 {AGENT_CLI_LABELS[cli]} 并准备流式输出...</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <TurnNavigator
        turns={turns}
        activeTurnIndex={activeTurnIndex}
        onSelectTurn={handleSelectTurn}
      />
    </div>
  );
}
