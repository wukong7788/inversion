import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import {
  bindImeCompositionHandlers,
  createImeCompositionTracker,
  isImeComposingKeyEvent,
} from "~/utils/ime";
import defaultProjectPromptConfig from "../../../../electron/lib/default-project-prompt.json";
import defaultSystemPromptConfig from "../../../../electron/lib/default-system-prompt.json";

export const DEFAULT_PROJECT_PROMPT_TEXT = defaultProjectPromptConfig.lines.join("\n");
export const DEFAULT_SYSTEM_PROMPT_TEXT = defaultSystemPromptConfig.lines.join("\n");

const STARRED_PLACEHOLDER_TOKEN = "{{starred}}";
const STARRED_PLACEHOLDER_PATTERN = /\{\{\s*starred\s*\}\}/i;
const NEAR_LIMIT_RATIO = 0.85;
export const MAX_PROJECT_PROMPT_LENGTH = defaultProjectPromptConfig.maxLength;

export function getNormalizedPromptLength(text: string): number {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .trim().length;
}

export function resolveSyncedModalDraft({
  justOpened,
  isDirty,
  initialPrompt,
  currentDraft,
}: {
  justOpened: boolean;
  isDirty: boolean;
  initialPrompt: string;
  currentDraft: string;
}): string {
  return justOpened || !isDirty ? initialPrompt : currentDraft;
}

interface ProjectPromptModalProps {
  isOpen: boolean;
  initialPrompt: string;
  defaultPrompt?: string;
  maxLength?: number;
  updatedAt?: string | null;
  starredSymbols?: string[];
  hasElectron: boolean;
  title?: string;
  subtitle?: string;
  placeholder?: string;
  hintText?: string;
  onClose: () => void;
  onSave: (prompt: string) => Promise<void>;
}

/**
 * Modal dialog for viewing and editing System-level or Project-level Agent Chat instructions.
 */
export function ProjectPromptModal({
  isOpen,
  initialPrompt,
  defaultPrompt = DEFAULT_PROJECT_PROMPT_TEXT,
  maxLength = MAX_PROJECT_PROMPT_LENGTH,
  updatedAt = null,
  starredSymbols = [],
  hasElectron,
  title = "项目提示词",
  subtitle = "对整个 Agent Chat 生效；每条消息发送时会自动附带此处配置的规则与约束。",
  placeholder = "输入适用于整个 Agent Chat 的项目级提示词（留空则不注入）...",
  hintText,
  onClose,
  onSave,
}: ProjectPromptModalProps) {
  const [draft, setDraft] = useState(initialPrompt);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imeRef = useRef(createImeCompositionTracker());
  const wasOpenRef = useRef(false);
  const isDirtyRef = useRef(false);

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!isOpen) {
      isDirtyRef.current = false;
      return;
    }
    if (justOpened) {
      isDirtyRef.current = false;
      setDraft(initialPrompt);
      setErrorMessage(null);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.selectionStart = el.value.length;
        el.selectionEnd = el.value.length;
      });
      return;
    }
    if (!isDirtyRef.current) {
      setDraft((prev) =>
        resolveSyncedModalDraft({
          justOpened: false,
          isDirty: false,
          initialPrompt,
          currentDraft: prev,
        }),
      );
    }
  }, [isOpen, initialPrompt]);

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isImeComposingKeyEvent(event, imeRef.current)) return;
      if (event.key === "Escape" && !saving) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  const hasStarredPlaceholder = STARRED_PLACEHOLDER_PATTERN.test(draft);
  const effectiveMaxLength =
    Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : MAX_PROJECT_PROMPT_LENGTH;
  const promptLength = getNormalizedPromptLength(draft);
  const isOverLimit = promptLength > effectiveMaxLength;
  const isNearLimit =
    !isOverLimit && effectiveMaxLength > 0 && promptLength / effectiveMaxLength >= NEAR_LIMIT_RATIO;
  const overageChars = Math.max(0, promptLength - effectiveMaxLength);
  const remainingChars = Math.max(0, effectiveMaxLength - promptLength);
  const limitWarningMessage = isOverLimit
    ? `${title}已超出 ${overageChars.toLocaleString()} 字（${promptLength.toLocaleString()} / ${effectiveMaxLength.toLocaleString()} 字），请精简后再保存`
    : null;
  const displayError = errorMessage || limitWarningMessage;

  const handleInsertStarredVariable = () => {
    if (!hasElectron || saving) return;
    isDirtyRef.current = true;
    setErrorMessage(null);
    const el = textareaRef.current;
    if (!el) {
      setDraft((prev) =>
        prev ? `${prev.trimEnd()}\n${STARRED_PLACEHOLDER_TOKEN}` : STARRED_PLACEHOLDER_TOKEN,
      );
      return;
    }
    const start = typeof el.selectionStart === "number" ? el.selectionStart : draft.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : draft.length;
    const nextValue = `${draft.slice(0, start)}${STARRED_PLACEHOLDER_TOKEN}${draft.slice(end)}`;
    setDraft(nextValue);
    const nextCursor = start + STARRED_PLACEHOLDER_TOKEN.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleSave = async () => {
    if (!hasElectron || saving || isOverLimit) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      await onSave(draft);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-prompt-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 px-5 py-4">
          <div>
            <h3
              id="project-prompt-dialog-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-medium text-slate-600 dark:text-slate-300 shrink-0">
                动态变量
              </span>
              <button
                type="button"
                disabled={!hasElectron || saving}
                onClick={handleInsertStarredVariable}
                className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300 disabled:opacity-50 transition-colors cursor-pointer"
                title="插入当前自选星标标的占位符，每次发送时自动替换为最新星标列表"
              >
                + 插入 {"{{starred}}"}
              </button>
              {hasStarredPlaceholder ? (
                <span className="text-emerald-600 dark:text-emerald-400">
                  已启用 · 发送时实时同步
                </span>
              ) : null}
            </div>
            <span
              className="truncate max-w-full text-slate-500 dark:text-slate-400 font-mono"
              title={starredSymbols.length > 0 ? starredSymbols.join(", ") : undefined}
            >
              {starredSymbols.length > 0
                ? `当前星标 (${starredSymbols.length}): ${starredSymbols.join(", ")}`
                : "当前暂无星标标的"}
            </span>
          </div>

          <Textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => {
              isDirtyRef.current = true;
              setErrorMessage(null);
              setDraft(e.target.value);
            }}
            {...bindImeCompositionHandlers(imeRef.current)}
            onKeyDown={(e) => {
              if (isImeComposingKeyEvent(e, imeRef.current)) return;
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleSave();
              }
            }}
            rows={10}
            disabled={!hasElectron || saving}
            aria-invalid={isOverLimit}
            placeholder={placeholder}
            className={cn(
              "w-full resize-y rounded-xl border bg-slate-50/70 dark:bg-slate-950/60 p-3 text-sm leading-relaxed text-slate-800 dark:text-slate-100",
              isOverLimit
                ? "border-red-500/70 focus-visible:ring-red-500"
                : "border-slate-200 dark:border-slate-800",
            )}
            aria-label={`${title}内容`}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
            <span>
              {hasElectron
                ? hintText || `Cmd/Ctrl + Enter 保存 · 留空保存可关闭${title}注入`
                : `仅在 Electron 桌面端支持编辑并持久化${title}`}
            </span>
            <div className="flex items-center gap-3 tabular-nums">
              <span
                data-testid="project-prompt-char-count"
                className={cn(
                  isOverLimit
                    ? "font-medium text-red-600 dark:text-red-400"
                    : isNearLimit
                      ? "font-medium text-amber-600 dark:text-amber-400"
                      : undefined,
                )}
              >
                {promptLength.toLocaleString()} / {effectiveMaxLength.toLocaleString()} 字
                {isOverLimit
                  ? `（超出 ${overageChars.toLocaleString()}）`
                  : isNearLimit
                    ? `（剩余 ${remainingChars.toLocaleString()}）`
                    : ""}
              </span>
              {updatedAt ? <span>上次保存: {new Date(updatedAt).toLocaleString()}</span> : null}
            </div>
          </div>

          {displayError ? (
            <div
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400"
            >
              {displayError}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 dark:border-slate-800 px-5 py-3 bg-slate-50/60 dark:bg-slate-950/40">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!hasElectron || saving || draft === defaultPrompt}
            onClick={() => {
              isDirtyRef.current = true;
              setErrorMessage(null);
              setDraft(defaultPrompt);
            }}
            className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            恢复默认
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={onClose}
              className="text-xs"
            >
              取消
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={!hasElectron || saving || isOverLimit}
              onClick={() => {
                void handleSave();
              }}
              className="text-xs bg-cyan-600 hover:bg-cyan-500 text-white"
            >
              {saving ? "保存中..." : "保存"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
