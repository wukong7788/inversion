import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

export const INITIAL_PROJECT_VISIBLE_CONVERSATIONS = 5;

interface ProjectSidebarGroupProps {
  project: AgentProject;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  activeProjectId: string | null;
  isCollapsed: boolean;
  isExpandedLimit: boolean;
  onToggleCollapse: () => void;
  onToggleLimit: (expanded: boolean) => void;
  onNewChatInProject?: (projectId: string | null) => void;
  onEditProject?: (project: AgentProject) => void;
  renderConversationRow: (conv: ConversationSummary) => ReactNode;
}

/**
 * Collapsible Agent Chat project group header with scoped creation/edit buttons and conversation list pagination.
 */
export function ProjectSidebarGroup({
  project,
  conversations,
  activeConversationId,
  activeProjectId,
  isCollapsed,
  isExpandedLimit,
  onToggleCollapse,
  onToggleLimit,
  onNewChatInProject,
  onEditProject,
  renderConversationRow,
}: ProjectSidebarGroupProps) {
  const hasActiveInside =
    activeProjectId === project.id ||
    conversations.some((conv) => conv.id === activeConversationId);
  const activeIndex = activeConversationId
    ? conversations.findIndex((conv) => conv.id === activeConversationId)
    : -1;
  const showAllConvs = isExpandedLimit || activeIndex >= INITIAL_PROJECT_VISIBLE_CONVERSATIONS;
  const visibleConvs = showAllConvs
    ? conversations
    : conversations.slice(0, INITIAL_PROJECT_VISIBLE_CONVERSATIONS);
  const hiddenCount = Math.max(0, conversations.length - visibleConvs.length);

  return (
    <div data-testid="project-group" className="space-y-1">
      <div
        className={cn(
          "group/proj flex items-center justify-between gap-1 rounded-xl px-2 py-1.5 transition-colors",
          hasActiveInside
            ? "bg-slate-200/60 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100"
            : "text-slate-700 hover:bg-slate-100/80 dark:text-slate-200 dark:hover:bg-slate-800/45",
        )}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          title={
            project.prompt.trim()
              ? `${project.name}（已配置项目提示词）`
              : `${project.name}（未设置项目提示词，仅使用系统提示词）`
          }
        >
          <span className="text-sm leading-none shrink-0">{project.icon}</span>
          <span className="text-xs font-semibold truncate">{project.name}</span>
          <span className="text-[10px] font-mono text-slate-400 shrink-0">
            {conversations.length}
          </span>
          <span className="text-[10px] text-slate-400 shrink-0">{isCollapsed ? "▸" : "▾"}</span>
        </button>
        <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover/proj:opacity-100">
          {onNewChatInProject ? (
            <button
              type="button"
              onClick={() => onNewChatInProject(project.id)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-xs text-slate-500 hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/80 dark:hover:text-slate-100 cursor-pointer"
              title={`在「${project.name}」中新建对话`}
              aria-label={`在${project.name}中新建对话`}
            >
              +
            </button>
          ) : null}
          {onEditProject ? (
            <button
              type="button"
              onClick={() => onEditProject(project)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[11px] text-slate-500 hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/80 dark:hover:text-slate-100 cursor-pointer"
              title={`编辑项目「${project.name}」与提示词`}
              aria-label={`编辑项目 ${project.name}`}
            >
              ✎
            </button>
          ) : null}
        </div>
      </div>

      {!isCollapsed ? (
        <div className="pl-2.5 space-y-1">
          {visibleConvs.length === 0 ? (
            <div className="px-2.5 py-1.5 text-[11px] text-slate-400">
              暂无对话 · 点击右侧 + 发起
            </div>
          ) : (
            visibleConvs.map((conv) => renderConversationRow(conv))
          )}
          {hiddenCount > 0 ? (
            <button
              type="button"
              onClick={() => onToggleLimit(true)}
              className="w-full px-2.5 py-1 text-left text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
            >
              展开显示（其余 {hiddenCount} 条）
            </button>
          ) : conversations.length > INITIAL_PROJECT_VISIBLE_CONVERSATIONS && showAllConvs ? (
            <button
              type="button"
              onClick={() => onToggleLimit(false)}
              className="w-full px-2.5 py-1 text-left text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
            >
              收起多余会话
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
