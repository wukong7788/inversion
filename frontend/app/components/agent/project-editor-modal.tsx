import { useEffect, useRef, useState } from "react";
import {
  MAX_PROJECT_PROMPT_LENGTH,
  getNormalizedPromptLength,
} from "~/components/agent/project-prompt-modal";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import {
  bindImeCompositionHandlers,
  createImeCompositionTracker,
  isImeComposingKeyEvent,
} from "~/utils/ime";
import defaultShortTermProjectPromptConfig from "../../../../electron/lib/default-short-term-project-prompt.json";
import defaultWeeklyIncomeProjectPromptConfig from "../../../../electron/lib/default-weekly-income-project-prompt.json";

const SHORT_TERM_TEMPLATE_PROMPT = defaultShortTermProjectPromptConfig.lines.join("\n");
const WEEKLY_INCOME_TEMPLATE_PROMPT = defaultWeeklyIncomeProjectPromptConfig.lines.join("\n");

export const PROJECT_ICON_OPTIONS = [
  "📈",
  "⚡",
  "🏦",
  "🎯",
  "💰",
  "🛡️",
  "🚀",
  "🔍",
  "📊",
  "💡",
  "📁",
];

interface ProjectEditorModalProps {
  isOpen: boolean;
  mode: "create" | "edit";
  project?: AgentProject | null;
  conversationCount?: number;
  starredSymbols?: string[];
  hasElectron: boolean;
  onClose: () => void;
  onSave: (payload: { name: string; icon: string; prompt: string }) => Promise<void>;
  onDelete?: (projectId: string) => Promise<void>;
}

/**
 * Modal dialog for creating or editing an Agent Chat project with its own icon, name, and instructions prompt.
 */
export function ProjectEditorModal({
  isOpen,
  mode,
  project = null,
  conversationCount = 0,
  starredSymbols = [],
  hasElectron,
  onClose,
  onSave,
  onDelete,
}: ProjectEditorModalProps) {
  const [name, setName] = useState(mode === "edit" && project ? project.name : "");
  const [icon, setIcon] = useState(mode === "edit" && project ? project.icon || "📁" : "⚡");
  const [prompt, setPrompt] = useState(mode === "edit" && project ? project.prompt : "");
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingTemplateKey, setConfirmingTemplateKey] = useState<
    "short-term" | "weekly-income" | null
  >(null);
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nameImeRef = useRef(createImeCompositionTracker());
  const promptImeRef = useRef(createImeCompositionTracker());
  const wasOpenRef = useRef(false);
  const loadedContextKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      loadedContextKeyRef.current = null;
      return;
    }
    const nextContextKey = `${mode}:${mode === "edit" ? (project?.id ?? "") : "new"}`;
    const shouldInitialize = !wasOpenRef.current || loadedContextKeyRef.current !== nextContextKey;
    wasOpenRef.current = true;
    if (!shouldInitialize) return;
    loadedContextKeyRef.current = nextContextKey;

    setName(mode === "edit" && project ? project.name : "");
    setIcon(mode === "edit" && project ? project.icon || "📁" : "⚡");
    setPrompt(mode === "edit" && project ? project.prompt : "");
    setConfirmingDelete(false);
    setConfirmingTemplateKey(null);
    setErrorMessage(null);
    requestAnimationFrame(() => {
      if (mode === "create") {
        nameInputRef.current?.focus();
      } else {
        textareaRef.current?.focus();
      }
    });
  }, [isOpen, mode, project]);

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving && !deleting) {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, saving, deleting, onClose]);

  if (!isOpen) return null;

  const trimmedName = name.trim();
  const promptLength = getNormalizedPromptLength(prompt);
  const isOverLimit = promptLength > MAX_PROJECT_PROMPT_LENGTH;
  const isNearLimit = !isOverLimit && promptLength / MAX_PROJECT_PROMPT_LENGTH >= 0.85;
  const hasStarredPlaceholder = /\{\{\s*starred\s*\}\}/i.test(prompt);
  const canSubmit = hasElectron && !saving && !deleting && trimmedName.length > 0 && !isOverLimit;

  const insertStarredPlaceholder = () => {
    if (!hasElectron || saving || deleting) return;
    setConfirmingTemplateKey(null);
    const el = textareaRef.current;
    const token = "{{starred}}";
    if (!el) {
      setPrompt((prev) => (prev ? `${prev.trimEnd()}\n${token}` : token));
      return;
    }
    const start = typeof el.selectionStart === "number" ? el.selectionStart : prompt.length;
    const end = typeof el.selectionEnd === "number" ? el.selectionEnd : prompt.length;
    const nextValue = `${prompt.slice(0, start)}${token}${prompt.slice(end)}`;
    setPrompt(nextValue);
    const nextCursor = start + token.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const applyProjectTemplate = (
    key: "short-term" | "weekly-income",
    defaultName: string,
    defaultIcon: string,
    templatePrompt: string,
  ) => {
    setErrorMessage(null);
    const needsOverwriteConfirm =
      prompt.trim().length > 0 && prompt.trim() !== templatePrompt.trim();
    if (needsOverwriteConfirm && confirmingTemplateKey !== key) {
      setConfirmingTemplateKey(key);
      return;
    }
    if (!name.trim()) {
      setName(defaultName);
    }
    setIcon(defaultIcon);
    setPrompt(templatePrompt);
    setConfirmingTemplateKey(null);
  };

  const handleSave = async () => {
    if (!canSubmit) {
      if (!trimmedName) setErrorMessage("请输入项目名称");
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    try {
      await onSave({ name: trimmedName, icon, prompt });
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!project || !onDelete || deleting) return;
    setDeleting(true);
    setErrorMessage(null);
    try {
      await onDelete(project.id);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-editor-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={() => {
        if (!saving && !deleting) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 px-5 py-4">
          <div>
            <h3
              id="project-editor-dialog-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              {mode === "create" ? "新建项目" : `编辑项目 · ${project?.name ?? ""}`}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              每个项目拥有独立提示词与会话分组；通用工具（Moomoo CLI / IBKR
              MCP）、技能和系统规则由系统提示词自动注入。
            </p>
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

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
            <div className="space-y-1.5">
              <label
                htmlFor="agent-project-name-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                项目名称
              </label>
              <input
                id="agent-project-name-input"
                ref={nameInputRef}
                type="text"
                maxLength={40}
                value={name}
                disabled={!hasElectron || saving || deleting}
                onChange={(e) => {
                  setErrorMessage(null);
                  setName(e.target.value);
                }}
                {...bindImeCompositionHandlers(nameImeRef.current)}
                onKeyDown={(e) => {
                  if (isImeComposingKeyEvent(e, nameImeRef.current)) return;
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void handleSave();
                  }
                }}
                placeholder="例如：短期期权机会、财报套利、重仓对冲"
                className="w-full h-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 text-sm text-slate-800 dark:text-slate-100 focus:outline-hidden focus:border-cyan-500"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                图标
              </span>
              <div className="flex items-center gap-1 flex-wrap">
                {PROJECT_ICON_OPTIONS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    disabled={!hasElectron || saving || deleting}
                    onClick={() => setIcon(item)}
                    className={cn(
                      "h-8 w-8 rounded-lg border text-sm flex items-center justify-center transition-colors cursor-pointer",
                      icon === item
                        ? "border-cyan-500 bg-cyan-500/15"
                        : "border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800",
                    )}
                    aria-label={`图标 ${item}`}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-medium text-slate-600 dark:text-slate-300 shrink-0">
                  项目专属提示词
                </span>
                <button
                  type="button"
                  disabled={!hasElectron || saving || deleting}
                  onClick={insertStarredPlaceholder}
                  className="inline-flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  + 插入 {"{{starred}}"}
                </button>
                {mode === "create" ? (
                  <>
                    <button
                      type="button"
                      disabled={!hasElectron || saving || deleting}
                      onClick={() =>
                        applyProjectTemplate(
                          "short-term",
                          "短期期权战术（1–2周）",
                          "⚡",
                          SHORT_TERM_TEMPLATE_PROMPT,
                        )
                      }
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium disabled:opacity-50 transition-colors cursor-pointer",
                        confirmingTemplateKey === "short-term"
                          ? "border-rose-500/45 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300",
                      )}
                      title="一键填入 5–14 DTE 短期期权战术提示词模板"
                    >
                      {confirmingTemplateKey === "short-term"
                        ? "⚠️ 确认覆盖当前提示词？"
                        : "⚡ 套用：短期期权战术（1–2周）模板"}
                    </button>
                    <button
                      type="button"
                      disabled={!hasElectron || saving || deleting}
                      onClick={() =>
                        applyProjectTemplate(
                          "weekly-income",
                          "每周稳健收租（$50–$200）",
                          "🏦",
                          WEEKLY_INCOME_TEMPLATE_PROMPT,
                        )
                      }
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium disabled:opacity-50 transition-colors cursor-pointer",
                        confirmingTemplateKey === "weekly-income"
                          ? "border-rose-500/45 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
                          : "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300",
                      )}
                      title="一键填入 7–14 DTE 每周稳健收租 $50–$200 提示词模板"
                    >
                      {confirmingTemplateKey === "weekly-income"
                        ? "⚠️ 确认覆盖当前提示词？"
                        : "🏦 套用：每周稳健收租（$50–$200）模板"}
                    </button>
                    {confirmingTemplateKey ? (
                      <button
                        type="button"
                        onClick={() => setConfirmingTemplateKey(null)}
                        className="text-[11px] text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                      >
                        取消
                      </button>
                    ) : null}
                  </>
                ) : null}
                {hasStarredPlaceholder ? (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    已启用 · 发送时自动替换为星标标的列表
                  </span>
                ) : null}
              </div>
              <span className="truncate max-w-full text-slate-500 dark:text-slate-400 font-mono">
                {starredSymbols.length > 0
                  ? `星标 (${starredSymbols.length}): ${starredSymbols.join(", ")}`
                  : "暂无本地星标"}
              </span>
            </div>

            <Textarea
              ref={textareaRef}
              value={prompt}
              disabled={!hasElectron || saving || deleting}
              onChange={(e) => {
                setErrorMessage(null);
                setConfirmingTemplateKey(null);
                setPrompt(e.target.value);
              }}
              {...bindImeCompositionHandlers(promptImeRef.current)}
              onKeyDown={(e) => {
                if (isImeComposingKeyEvent(e, promptImeRef.current)) return;
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void handleSave();
                }
              }}
              rows={9}
              aria-label="项目专属提示词内容"
              aria-invalid={isOverLimit}
              placeholder="定义该项目的专属期权思路、DTE 周期、筛选纪律、仓位上限与输出格式（留空则仅使用系统提示词）..."
              className={cn(
                "w-full resize-y rounded-xl border bg-slate-50/70 dark:bg-slate-950/60 p-3 text-sm leading-relaxed text-slate-800 dark:text-slate-100",
                isOverLimit
                  ? "border-red-500/70 focus-visible:ring-red-500"
                  : "border-slate-200 dark:border-slate-800",
              )}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
              <span>
                Cmd/Ctrl + Enter 保存 · 通用工具（Moomoo CLI / IBKR MCP）由系统提示词自动注入
              </span>
              <span
                className={cn(
                  "tabular-nums",
                  isOverLimit
                    ? "font-medium text-red-600 dark:text-red-400"
                    : isNearLimit
                      ? "font-medium text-amber-600 dark:text-amber-400"
                      : undefined,
                )}
              >
                {promptLength.toLocaleString()} / {MAX_PROJECT_PROMPT_LENGTH.toLocaleString()} 字
              </span>
            </div>
          </div>

          {confirmingDelete && mode === "edit" && project ? (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-xs space-y-2">
              <p className="font-medium text-red-700 dark:text-red-300">
                确认删除项目「{project.name}」？
              </p>
              <p className="text-red-600/90 dark:text-red-300/90 leading-relaxed">
                将删除该项目的专属提示词配置；原有的 {conversationCount}{" "}
                条历史会话不会被删除，会自动转为“自由对话（仅使用系统提示词）”。
              </p>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={deleting}
                  onClick={() => setConfirmingDelete(false)}
                  className="h-7 text-xs"
                >
                  保留项目
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  className="h-7 text-xs bg-red-600 hover:bg-red-700 text-white"
                >
                  {deleting ? "删除中..." : "确认删除项目"}
                </Button>
              </div>
            </div>
          ) : null}

          {errorMessage ? (
            <div
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400"
            >
              {errorMessage}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200/80 dark:border-slate-800 px-5 py-3 bg-slate-50/60 dark:bg-slate-950/40">
          <div>
            {mode === "edit" && onDelete && project && !confirmingDelete ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving || deleting}
                onClick={() => setConfirmingDelete(true)}
                className="text-xs text-red-600 hover:text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                删除项目
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saving || deleting}
              onClick={onClose}
              className="text-xs"
            >
              取消
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={!canSubmit}
              onClick={() => void handleSave()}
              className="text-xs bg-cyan-600 hover:bg-cyan-500 text-white"
            >
              {saving ? "保存中..." : mode === "create" ? "创建项目" : "保存设置"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
