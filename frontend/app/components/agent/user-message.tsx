import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { parseQuotedUserMessageSegments } from "~/utils/agent-quote";
import { formatTime } from "~/utils/agent-strategy-parser";
import {
  bindImeCompositionHandlers,
  createImeCompositionTracker,
  isImeComposingKeyEvent,
} from "~/utils/ime";
import { MessageCopyButton } from "./message-copy-button";

interface UserMessageProps {
  content: string;
  createdAt: string;
  disabled?: boolean;
  onResend?: (editedContent: string) => Promise<boolean | void> | boolean | void;
}

export function UserMessage({ content, createdAt, disabled = false, onResend }: UserMessageProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(content);
  const [submitting, setSubmitting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imeTrackerRef = useRef(createImeCompositionTracker());

  useEffect(() => {
    if (!isEditing) {
      setDraft(content);
    }
  }, [content, isEditing]);

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      const el = textareaRef.current;
      el.focus();
      el.selectionStart = el.value.length;
      el.selectionEnd = el.value.length;
    }
  }, [isEditing]);

  const handleCancel = () => {
    setDraft(content);
    setIsEditing(false);
  };

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !onResend || disabled || submitting) return;
    setSubmitting(true);
    try {
      const result = await onResend(trimmed);
      if (result !== false) {
        setIsEditing(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (isEditing) {
    return (
      <div className="mx-auto w-full max-w-4xl flex justify-end">
        <div className="w-full max-w-[80%] rounded-2xl rounded-br-md border border-cyan-400/60 bg-white/95 dark:bg-slate-950/90 px-4 py-3 text-sm text-slate-800 dark:text-slate-100 shadow-sm">
          <Textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            {...bindImeCompositionHandlers(imeTrackerRef.current)}
            onKeyDown={(e) => {
              if (isImeComposingKeyEvent(e, imeTrackerRef.current)) return;
              if (e.key === "Escape") {
                e.preventDefault();
                handleCancel();
                return;
              }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={3}
            disabled={submitting}
            className="w-full resize-y border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-2 text-sm text-slate-800 dark:text-slate-100 focus-visible:ring-1 focus-visible:ring-cyan-500"
            aria-label="编辑消息内容"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400 dark:text-slate-500">
              Cmd/Ctrl + Enter 发送 · Esc 取消
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCancel}
                disabled={submitting}
                className="h-7 px-2.5 text-xs"
              >
                取消
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => {
                  void handleSubmit();
                }}
                disabled={!draft.trim() || disabled || submitting}
                className="h-7 px-3 text-xs bg-cyan-600 hover:bg-cyan-500 text-white"
              >
                {submitting ? "发送中..." : "发送"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const segments = parseQuotedUserMessageSegments(content);
  const formattedTime = formatTime(createdAt);

  return (
    <div className="mx-auto w-full max-w-4xl flex justify-end">
      <div
        data-testid="user-message-container"
        className="group/user-msg relative max-w-[80%] min-w-[120px] z-10 group-hover/user-msg:z-30 group-focus-within/user-msg:z-30"
      >
        <div className="rounded-2xl rounded-br-xs border border-slate-200/90 bg-slate-100/95 px-3.5 py-2 text-sm text-slate-800 shadow-xs dark:border-slate-700/70 dark:bg-slate-800/90 dark:text-slate-100">
          <div data-quotable-role="user" className="space-y-2.5">
            {segments.map((seg, sIdx) => (
              <div
                key={sIdx}
                className={cn(
                  sIdx > 0 && "pt-2.5 border-t border-slate-200/90 dark:border-slate-700/60",
                )}
              >
                {seg.quote ? (
                  <div className="mb-1.5 rounded-lg border-l-2 border-cyan-500 bg-slate-200/70 px-2.5 py-1.5 text-xs leading-relaxed text-slate-600 dark:border-cyan-400 dark:bg-slate-900/60 dark:text-slate-300 whitespace-pre-wrap line-clamp-4">
                    {seg.quote}
                  </div>
                ) : null}
                {seg.body ? (
                  <p className="whitespace-pre-wrap leading-relaxed text-slate-900 dark:text-slate-100">
                    {seg.body}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
        {/* Hover/focus-revealed timestamp and actions keep user bubbles compact by default */}
        <div
          data-testid="user-message-hover-actions"
          className="absolute top-full right-0 z-30 hidden -mt-2 pt-2.5 pb-2 px-1 group-hover/user-msg:flex group-focus-within/user-msg:flex pointer-events-auto"
        >
          <div className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200/85 bg-white/95 px-2 py-0.5 text-[11px] text-slate-500 shadow-sm backdrop-blur-xs dark:border-slate-700/85 dark:bg-slate-900/95 dark:text-slate-400">
            {formattedTime ? (
              <>
                <span className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                  {formattedTime}
                </span>
                <span aria-hidden="true" className="h-2.5 w-px bg-slate-200 dark:bg-slate-700" />
              </>
            ) : null}
            <MessageCopyButton text={content} tone="assistant" />
            {onResend ? (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                disabled={disabled}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-200 disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
                title="修改后重新发送"
                aria-label="修改后重新发送"
              >
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="h-3 w-3"
                  aria-hidden="true"
                >
                  <path
                    d="M11.5 2.5a1.414 1.414 0 0 1 2 2L5.25 12.75 2.5 13.5l.75-2.75L11.5 2.5Z"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>修改</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
