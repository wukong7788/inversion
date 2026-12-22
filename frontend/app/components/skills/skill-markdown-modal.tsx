import { useEffect, useRef, useState } from "react";
import { MarkdownViewer } from "~/components/markdown-viewer";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { CheckIcon, CopyIcon } from "~/components/ui/icons";
import { copyTextToClipboard } from "~/utils/clipboard";
import type { SkillItem } from "~/utils/skills.server";

export interface SkillMarkdownModalProps {
  skill: SkillItem | null;
  onClose: () => void;
}

export function SkillMarkdownModal({ skill, onClose }: SkillMarkdownModalProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copySeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    if (!skill) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [skill, onClose]);

  useEffect(() => {
    copySeqRef.current += 1;
    setCopied(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [skill?.id]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copySeqRef.current += 1;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  if (!skill) return null;

  const handleCopyMarkdown = () => {
    const seq = ++copySeqRef.current;
    void copyTextToClipboard(skill.rawMarkdown).then((ok) => {
      if (!ok || !mountedRef.current || seq !== copySeqRef.current) return;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      setCopied(true);
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current && seq === copySeqRef.current) {
          setCopied(false);
        }
        copyTimerRef.current = null;
      }, 2000);
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="skill-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/55 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="relative flex flex-col w-full max-w-4xl max-h-[88vh] bg-white dark:bg-slate-900 border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-3.5 bg-slate-50/90 dark:bg-slate-950/90 shrink-0"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Badge
              variant="outline"
              className="font-mono text-[10px] px-1.5 py-0.5 font-medium shrink-0 border-cyan-500/30 text-cyan-700 dark:text-cyan-300 bg-cyan-500/10"
            >
              SKILL.md
            </Badge>
            <h3
              id="skill-modal-title"
              className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate"
            >
              {skill.title}
            </h3>
            <span className="font-mono text-xs text-slate-400 dark:text-slate-500 shrink-0">
              {skill.name}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleCopyMarkdown}
              className="h-7 px-2 text-xs text-slate-600 dark:text-slate-300 gap-1 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              title="复制完整 Markdown 文本"
            >
              {copied ? (
                <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <CheckIcon size={13} /> 已复制全文
                </span>
              ) : (
                <span className="flex items-center gap-1">
                  <CopyIcon size={13} /> 复制全文
                </span>
              )}
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭预览"
              className="size-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 scrollbar-thin bg-slate-50/30 dark:bg-slate-950/30">
          <MarkdownViewer content={skill.rawMarkdown} />
        </div>
      </div>
    </div>
  );
}
