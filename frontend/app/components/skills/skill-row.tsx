import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  TerminalIcon,
} from "~/components/ui/icons";
import { Switch } from "~/components/ui/switch";
import { cn } from "~/lib/utils";
import { copyTextToClipboard } from "~/utils/clipboard";
import type { SkillItem } from "~/utils/skills.server";

interface SkillActionResponse {
  success?: boolean;
  error?: string;
}

export interface SkillRowProps {
  skill: SkillItem;
  expanded: boolean;
  showCategoryLabel: boolean;
  onToggleExpand: () => void;
  onOpenMarkdown: (skill: SkillItem) => void;
  onActionError: (error: string | null) => void;
}

export function SkillRow({
  skill,
  expanded,
  showCategoryLabel,
  onToggleExpand,
  onOpenMarkdown,
  onActionError,
}: SkillRowProps) {
  const fetcher = useFetcher<SkillActionResponse>();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copySeqRef = useRef(0);
  const mountedRef = useRef(true);

  const busy = fetcher.state !== "idle";
  const effectiveEnabled = fetcher.formData
    ? fetcher.formData.get("enabled") === "true"
    : skill.enabled;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.success === false) {
      onActionError(fetcher.data.error ?? "更新技能状态失败");
    }
  }, [fetcher.data, fetcher.state, onActionError]);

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

  const handleToggle = () => {
    onActionError(null);
    void fetcher.submit(
      { skillId: skill.id, enabled: String(!effectiveEnabled) },
      { method: "post" },
    );
  };

  const handleCopyCli = () => {
    if (!skill.cliSnippet) return;
    const seq = ++copySeqRef.current;
    void copyTextToClipboard(skill.cliSnippet).then((ok) => {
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
      className={cn(
        "px-6 py-4 transition-colors",
        !effectiveEnabled && "bg-slate-50/40 dark:bg-slate-950/20",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3
              className={cn(
                "text-sm font-semibold tracking-tight",
                effectiveEnabled
                  ? "text-slate-900 dark:text-slate-100"
                  : "text-slate-500 dark:text-slate-400",
              )}
            >
              {skill.title}
            </h3>
            <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
              {skill.name}
            </span>
            {showCategoryLabel && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {skill.categoryLabel}
                </span>
              </>
            )}
          </div>

          <p
            className={cn(
              "text-xs leading-relaxed",
              effectiveEnabled
                ? "text-slate-600 dark:text-slate-300"
                : "text-slate-500 dark:text-slate-400",
            )}
          >
            {skill.details.purpose}
          </p>

          {skill.tags.length > 0 && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {skill.tags.join(" · ")}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 pt-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={onToggleExpand}
            className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 gap-1"
          >
            <span>{expanded ? "收起" : "详情"}</span>
            <ChevronDownIcon
              size={13}
              className={cn("transition-transform duration-150", expanded && "rotate-180")}
            />
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenMarkdown(skill)}
            className="h-7 px-2.5 text-xs gap-1.5"
            style={{ borderColor: "var(--shell-border)" }}
          >
            <BookOpenIcon size={13} />
            <span>SKILL.md</span>
          </Button>

          <span className="h-4 w-px bg-slate-200/80 dark:bg-slate-800 mx-0.5" aria-hidden="true" />

          <div className="flex items-center gap-2">
            <span
              className={cn(
                "size-1.5 rounded-full shrink-0",
                effectiveEnabled ? "bg-emerald-500" : "bg-slate-400 dark:bg-slate-600",
              )}
              aria-hidden="true"
            />
            <span
              className={cn(
                "text-xs whitespace-nowrap",
                effectiveEnabled
                  ? "text-slate-700 dark:text-slate-300"
                  : "text-slate-400 dark:text-slate-500",
              )}
            >
              {effectiveEnabled ? "已启用" : "已停用"}
            </span>
            <Switch
              checked={effectiveEnabled}
              disabled={busy}
              onCheckedChange={handleToggle}
              aria-label={`切换技能 ${skill.name} 的启用状态`}
              title={effectiveEnabled ? "点击停用此技能" : "点击启用此技能"}
            />
          </div>
        </div>
      </div>

      {expanded && (
        <div className="mt-3.5 pt-3.5 border-t border-slate-200/70 dark:border-slate-800/70 space-y-3">
          <dl className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2.5 text-xs">
            <div className="space-y-1">
              <dt className="font-medium text-slate-800 dark:text-slate-200">触发与适用场景</dt>
              <dd className="leading-relaxed text-slate-600 dark:text-slate-400">
                {skill.details.triggerScenario}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="font-medium text-slate-800 dark:text-slate-200">输入事实与输出契约</dt>
              <dd className="leading-relaxed text-slate-600 dark:text-slate-400 space-y-0.5">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">输入：</span>
                  {skill.details.keyInputs}
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">输出：</span>
                  {skill.details.expectedOutput}
                </div>
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            {skill.cliSnippet ? (
              <>
                <div className="flex items-center gap-2 min-w-0 flex-1 rounded-lg bg-slate-100/85 dark:bg-slate-950/60 px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:text-cyan-300">
                  <TerminalIcon size={13} className="text-slate-400 dark:text-cyan-400 shrink-0" />
                  <code className="truncate">{skill.cliSnippet}</code>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCopyCli}
                  className="h-7 px-2 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 shrink-0"
                  title="复制运行命令"
                >
                  {copied ? (
                    <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <CheckIcon size={13} /> 已复制
                    </span>
                  ) : (
                    <span className="flex items-center gap-1">
                      <CopyIcon size={13} /> 复制 CLI
                    </span>
                  )}
                </Button>
              </>
            ) : (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                规范指南型技能 · 由 Agent 遵循系统规则自动触发
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
