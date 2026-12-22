import { useEffect, useRef, useState } from "react";
import type { GroupedChatEntry } from "~/components/agent/tool-call-card";
import { cn } from "~/lib/utils";
import { parseQuotedUserMessage } from "~/utils/agent-quote";

export interface TimelineTurn {
  index: number;
  entryKey: string;
  userText: string;
  assistantPreview: string;
  timeLabel: string;
}

/**
 * Strips Markdown formatting and fenced `option-card` JSON blocks into concise plain text
 * suitable for the turn navigator hover preview card.
 */
export function formatTurnPreviewText(raw: string): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/```(?:option-cards?)\n[\s\S]*?(?:```|$)/gi, " [期权策略卡片] ")
    .replace(/```[\s\S]*?(?:```|$)/g, " [代码块] ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

/**
 * Formats an ISO timestamp into compact `HH:mm` 24-hour label for turn previews.
 */
export function formatTurnTime(iso: string): string {
  if (!iso) return "";
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "";
  try {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

/**
 * Extracts user-initiated conversation turns and pairs each with its assistant response preview.
 */
export function extractTimelineTurns(entries: GroupedChatEntry[]): TimelineTurn[] {
  const turns: TimelineTurn[] = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.kind !== "single" || entry.item.kind !== "message" || entry.item.role !== "user") {
      continue;
    }

    const userItem = entry.item;
    const parsedQuote = parseQuotedUserMessage(userItem.content);
    const rawUserPrompt = parsedQuote.body.trim() || userItem.content;
    const userText = formatTurnPreviewText(rawUserPrompt) || "（空白消息）";

    const assistantParts: string[] = [];
    let hasToolCall = false;
    for (let j = i + 1; j < entries.length; j++) {
      const next = entries[j];
      if (next.kind === "single" && next.item.kind === "message") {
        if (next.item.role === "user") break;
        if (next.item.content) {
          const text = formatTurnPreviewText(next.item.content);
          if (text) assistantParts.push(text);
        }
      } else {
        hasToolCall = true;
      }
    }

    const assistantPreview =
      assistantParts.join(" ") || (hasToolCall ? "正在调用工具 / 暂无文本回复" : "等待回复...");

    turns.push({
      index: turns.length,
      entryKey: entry.key,
      userText,
      assistantPreview,
      timeLabel: formatTurnTime(userItem.createdAt),
    });
  }

  return turns;
}

interface TurnNavigatorProps {
  turns: TimelineTurn[];
  activeTurnIndex: number;
  onSelectTurn: (turnIndex: number) => void;
}

/**
 * Vertical dot-rail quick turn navigator with hover preview cards anchored on the right edge
 * of the chat timeline.
 */
export function TurnNavigator({ turns, activeTurnIndex, onSelectTurn }: TurnNavigatorProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [cardTopPx, setCardTopPx] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const firstTurnKey = turns[0]?.entryKey ?? "";

  useEffect(() => {
    setHoveredIndex(null);
  }, [turns.length, firstTurnKey]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  if (turns.length < 2) {
    return null;
  }

  const cancelClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      setHoveredIndex(null);
    }, 100);
  };

  const handleHoverDot = (turnIndex: number, buttonEl: HTMLButtonElement) => {
    cancelClose();
    setHoveredIndex(turnIndex);
    const railEl = railRef.current;
    if (railEl) {
      const railRect = railEl.getBoundingClientRect();
      const btnRect = buttonEl.getBoundingClientRect();
      const relativeCenter = btnRect.top - railRect.top + btnRect.height / 2;
      const clampedTop = Math.max(
        0,
        Math.min(Math.max(0, railRect.height - 132), relativeCenter - 64),
      );
      setCardTopPx(clampedTop);
    }
  };

  const hoveredTurn = hoveredIndex !== null ? (turns[hoveredIndex] ?? null) : null;

  return (
    <nav
      ref={railRef}
      aria-label="对话回合快速导航"
      data-testid="turn-navigator"
      onMouseLeave={scheduleClose}
      className="absolute right-3 top-1/2 -translate-y-1/2 z-30 flex items-center select-none"
    >
      {hoveredTurn ? (
        <div
          role="tooltip"
          data-testid="turn-navigator-preview"
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
          onClick={() => {
            onSelectTurn(hoveredTurn.index);
            setHoveredIndex(null);
          }}
          style={{ top: `${cardTopPx}px` }}
          className="absolute right-full mr-2.5 w-80 max-w-[calc(100vw-5rem)] rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-4 shadow-lg cursor-pointer transition-[top] duration-100"
        >
          <div className="text-[15px] font-semibold leading-snug text-slate-900 dark:text-slate-100 line-clamp-2 break-words">
            {hoveredTurn.userText}
          </div>
          <div className="mt-1.5 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400 line-clamp-3 break-words">
            {hoveredTurn.assistantPreview}
          </div>
          <div className="mt-3 flex items-center justify-between text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
            <span>
              {hoveredTurn.index + 1} of {turns.length}
            </span>
            {hoveredTurn.timeLabel ? <span>{hoveredTurn.timeLabel}</span> : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-col items-center gap-1 py-2 px-1 max-h-[62vh] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {turns.map((turn) => {
          const isActive = turn.index === activeTurnIndex;
          const isHovered = turn.index === hoveredIndex;
          return (
            <button
              key={turn.entryKey}
              type="button"
              onClick={() => onSelectTurn(turn.index)}
              onMouseEnter={(e) => handleHoverDot(turn.index, e.currentTarget)}
              onFocus={(e) => handleHoverDot(turn.index, e.currentTarget)}
              aria-label={`跳转到第 ${turn.index + 1} 轮对话：${turn.userText.slice(0, 40)}`}
              aria-current={isActive ? "step" : undefined}
              className="group flex h-4 w-4 shrink-0 items-center justify-center rounded-full cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-cyan-500/60"
            >
              <span
                className={cn(
                  "rounded-full transition-all duration-150",
                  isActive || isHovered
                    ? "h-2 w-2 bg-slate-700 dark:bg-slate-200 scale-110"
                    : "h-1.5 w-1.5 bg-slate-300 dark:bg-slate-600 group-hover:bg-slate-500 dark:group-hover:bg-slate-400",
                )}
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
