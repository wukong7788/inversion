import { useEffect, useRef } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SkillsIcon } from "~/components/ui/icons";
import { cn } from "~/lib/utils";

interface SkillMenuPopoverProps {
  skills: SkillManifest[];
  selectedIndex: number;
  onSelectSkill: (skill: SkillManifest, withExample?: boolean) => void;
  onClose: () => void;
}

export function SkillMenuPopover({
  skills,
  selectedIndex,
  onSelectSkill,
  onClose,
}: SkillMenuPopoverProps) {
  const listRef = useRef<HTMLDivElement>(null);

  // Auto scroll active item into view
  useEffect(() => {
    if (!listRef.current) return;
    const activeEl = listRef.current.children[selectedIndex] as HTMLElement | undefined;
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [selectedIndex]);

  return (
    <div
      className="absolute bottom-full mb-3 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border rounded-2xl shadow-xl overflow-hidden flex flex-col"
      style={{
        borderColor: "var(--shell-border)",
      }}
    >
      {/* Popover Header */}
      <div
        className="px-4 py-2.5 border-b flex items-center justify-between text-xs"
        style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
      >
        <div className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200">
          <SkillsIcon size={14} className="text-cyan-600 dark:text-cyan-400 shrink-0" />
          <span>可用技能 (Skills)</span>
          <Badge
            variant="outline"
            className="text-[10px] h-4 px-1.5 border-cyan-500/30 text-cyan-600 dark:text-cyan-400 font-mono tabular-nums"
          >
            {skills.length}
          </Badge>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <span>
            <kbd className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">↑</kbd>
            <kbd className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded ml-0.5">
              ↓
            </kbd>{" "}
            切换
          </span>
          <span>
            <kbd className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">
              Enter
            </kbd>{" "}
            选择
          </span>
          <span>
            <kbd className="font-mono bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded">Esc</kbd>{" "}
            关闭
          </span>
          <button
            type="button"
            onClick={onClose}
            className="hover:text-slate-600 dark:hover:text-slate-200 ml-1 text-xs"
            title="关闭"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Popover List */}
      <div
        ref={listRef}
        className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/50 p-1"
      >
        {skills.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            未找到匹配的 Skill（输入关键词继续筛选，或按 Esc 关闭）
          </div>
        ) : (
          skills.map((skill, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <div
                key={skill.id}
                onClick={() => onSelectSkill(skill, false)}
                className={cn(
                  "p-2.5 rounded-xl cursor-pointer transition-all flex items-start justify-between gap-3 text-left",
                  isSelected
                    ? "bg-cyan-50/80 dark:bg-cyan-950/40 border border-cyan-400/40 shadow-xs"
                    : "hover:bg-slate-50 dark:hover:bg-slate-800/40 border border-transparent",
                )}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 select-none">
                    <SkillsIcon size={12} />
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold text-cyan-600 dark:text-cyan-400">
                        /{skill.id}
                      </span>
                      {skill.displayName && skill.displayName !== skill.id && (
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          {skill.displayName}
                        </span>
                      )}
                      <Badge
                        variant="secondary"
                        className="text-[9px] h-3.5 px-1 font-mono uppercase bg-slate-100 dark:bg-slate-800 text-slate-500"
                      >
                        {skill.riskLevel || "read"}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {skill.description}
                    </p>
                    {skill.examplePrompt && (
                      <p className="text-[10px] text-slate-400 font-mono pt-0.5 truncate">
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          示例:{" "}
                        </span>
                        {skill.examplePrompt}
                      </p>
                    )}
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-1.5 self-center">
                  {skill.examplePrompt ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectSkill(skill, true);
                      }}
                      className="h-6 text-[10px] px-2 border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 font-medium"
                      title="填入预设完整示例指令"
                    >
                      填入示例
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant={isSelected ? "default" : "ghost"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectSkill(skill, false);
                    }}
                    className={cn(
                      "h-6 text-[10px] px-2 font-medium",
                      isSelected
                        ? "bg-cyan-500 hover:bg-cyan-600 text-white"
                        : "text-slate-400 hover:text-slate-700 dark:hover:text-slate-200",
                    )}
                  >
                    选择 ↵
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
