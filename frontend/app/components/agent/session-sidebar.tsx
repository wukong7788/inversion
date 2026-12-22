import { useEffect, useRef, useState } from "react";
import {
  ConversationActionMenu,
  estimateConversationMenuHeight,
} from "~/components/agent/conversation-action-menu";
import { ProjectSidebarGroup } from "~/components/agent/project-sidebar-group";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { AGENT_CLI_LABELS } from "~/types/agent";
import {
  formatCompactRelativeTime,
  groupActiveConversationsByProject,
  partitionAndFilterConversations,
} from "~/utils/agent-strategy-parser";
import { copyTextToClipboard } from "~/utils/clipboard";
import {
  bindImeCompositionHandlers,
  createImeCompositionTracker,
  isImeComposingKeyEvent,
} from "~/utils/ime";

const DEFAULT_SIDEBAR_WIDTH = 272;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 480;
const SIDEBAR_WIDTH_STORAGE_KEY = "agent_session_sidebar_width";

function clampSidebarWidth(width: number): number {
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

interface SessionSidebarProps {
  conversations: ConversationSummary[];
  projects?: AgentProject[];
  activeConversationId: string | null;
  activeProjectId?: string | null;
  onNewChat: () => void;
  onNewChatInProject?: (projectId: string | null) => void;
  onCreateProject?: () => void;
  onEditProject?: (project: AgentProject) => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, nextTitle: string) => Promise<void> | void;
  onTogglePin: (conv: ConversationSummary) => Promise<void> | void;
  onToggleArchive: (conv: ConversationSummary) => Promise<void> | void;
  onMoveConversationToProject?: (convId: string, projectId: string | null) => Promise<void> | void;
  onDeleteConversation: (id: string) => Promise<void> | void;
}

export interface DeleteConversationConfirmDialogProps {
  conversation: ConversationSummary | null;
  deleting?: boolean;
  onCancel: () => void;
  onConfirm: (id: string) => void;
}

/**
 * Confirmation modal shown before permanently deleting a conversation file.
 */
export function DeleteConversationConfirmDialog({
  conversation,
  deleting = false,
  onCancel,
  onConfirm,
}: DeleteConversationConfirmDialogProps) {
  useEffect(() => {
    if (!conversation || typeof document === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) {
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [conversation, deleting, onCancel]);

  if (!conversation) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-conversation-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={() => {
        if (!deleting) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800">
          <h3
            id="delete-conversation-dialog-title"
            className="text-sm font-semibold text-slate-900 dark:text-slate-100"
          >
            确认删除会话
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            即将永久删除会话「
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {conversation.title}
            </span>
            」（<span className="font-mono text-[11px]">{conversation.id}</span>）。
          </p>
        </div>

        <div className="px-5 py-3.5 space-y-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          <p className="text-rose-600 dark:text-rose-400 font-medium">
            此操作不可恢复，将永久删除该会话及其全部历史消息与工具记录。
          </p>
          <p>
            删除后若当前正在查看此会话，界面将自动切换至其他活跃会话或新建空白对话；若仅需隐藏列表，建议取消并改用「归档会话」。
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 dark:border-slate-800 px-5 py-3 bg-slate-50/60 dark:bg-slate-950/40">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={deleting}
            onClick={onCancel}
            className="text-xs"
          >
            取消
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={deleting}
            onClick={() => onConfirm(conversation.id)}
            className="text-xs border-rose-600 bg-rose-600 text-white hover:border-rose-700 hover:bg-rose-700 dark:border-rose-600 dark:bg-rose-600 dark:hover:border-rose-500 dark:hover:bg-rose-500"
          >
            {deleting ? "删除中..." : "确认删除"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SessionSidebar({
  conversations,
  projects = [],
  activeConversationId,
  activeProjectId = null,
  onNewChat,
  onNewChatInProject,
  onCreateProject,
  onEditProject,
  onSelectConversation,
  onRenameConversation,
  onTogglePin,
  onToggleArchive,
  onMoveConversationToProject,
  onDeleteConversation,
}: SessionSidebarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});
  const [expandedProjectLimits, setExpandedProjectLimits] = useState<Record<string, boolean>>({});
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [openMenuState, setOpenMenuState] = useState<{
    convId: string;
    top: number;
    left: number;
  } | null>(null);
  const [copiedIdKey, setCopiedIdKey] = useState<string | null>(null);
  const [pendingDeleteConv, setPendingDeleteConv] = useState<ConversationSummary | null>(null);
  const [deletingConv, setDeletingConv] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const renameImeRef = useRef(createImeCompositionTracker());
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const latestWidthRef = useRef(DEFAULT_SIDEBAR_WIDTH);

  useEffect(() => {
    latestWidthRef.current = sidebarWidth;
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          setSidebarWidth(clampSidebarWidth(parsed));
        }
      }
    } catch {
      // Ignore storage access failures in restricted environments.
    }
  }, []);

  const persistSidebarWidth = (nextWidth: number) => {
    const clamped = clampSidebarWidth(nextWidth);
    latestWidthRef.current = clamped;
    setSidebarWidth(clamped);
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage access failures in restricted environments.
    }
  };

  useEffect(() => {
    if (!isResizing) return;

    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const clamped = clampSidebarWidth(drag.startWidth + (event.clientX - drag.startX));
      latestWidthRef.current = clamped;
      setSidebarWidth(clamped);
    };

    const handlePointerEnd = () => {
      dragStateRef.current = null;
      setIsResizing(false);
      try {
        window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(latestWidthRef.current));
      } catch {
        // Ignore storage access failures in restricted environments.
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, [isResizing]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const openMenuConvId = openMenuState?.convId ?? null;

  useEffect(() => {
    if (!openMenuConvId || typeof document === "undefined") return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target || !(target as HTMLElement).closest?.("[data-conv-menu-root]")) {
        setOpenMenuState(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenMenuState(null);
    };
    const handleResize = () => setOpenMenuState(null);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [openMenuConvId]);

  const handleCopyId = async (value: string, key: string) => {
    const ok = await copyTextToClipboard(value);
    if (!ok) return;
    setCopiedIdKey(key);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedIdKey((prev) => (prev === key ? null : prev));
    }, 1600);
  };

  const commitRename = async (id: string) => {
    const trimmed = editingTitle.trim();
    setEditingConvId(null);
    if (!trimmed) return;
    await onRenameConversation(id, trimmed);
  };

  const projectNamesById = new Map(projects.map((project) => [project.id, project.name]));
  const { isSearching, activeConversations, archivedConversations, matchedConversations } =
    partitionAndFilterConversations(conversations, searchQuery, projectNamesById);
  const { projectGroups, ungroupedConversations } = groupActiveConversationsByProject(
    activeConversations,
    projects,
  );

  const renderConversationRow = (conv: ConversationSummary) => {
    const isSelected = conv.id === activeConversationId;
    const isEditing = editingConvId === conv.id;
    const isMenuOpen = openMenuConvId === conv.id;
    const isCopied = copiedIdKey === conv.id;
    const relativeAge = formatCompactRelativeTime(conv.updatedAt || conv.createdAt);
    const replySource = conv.replySource;
    const replyLabel =
      replySource === "mixed"
        ? "Agy + Codex"
        : replySource === "agy" || replySource === "codex"
          ? AGENT_CLI_LABELS[replySource]
          : null;
    const rowTooltip = [
      conv.title,
      `ID: ${conv.id}`,
      conv.agyConversationId ? `Agy ID: ${conv.agyConversationId}` : null,
      conv.toolCallCount ? `工具调用: ${conv.toolCallCount} 次` : null,
    ]
      .filter(Boolean)
      .join("\n");

    return (
      <div
        key={conv.id}
        data-testid="conversation-row"
        data-conversation-id={conv.id}
        onClick={() => {
          setOpenMenuState(null);
          onSelectConversation(conv.id);
        }}
        title={rowTooltip}
        className={cn(
          "group/conv relative flex min-h-10 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left cursor-pointer transition-colors border",
          isSelected
            ? "bg-cyan-50/85 border-cyan-400/40 text-cyan-900 dark:bg-cyan-950/45 dark:border-cyan-500/35 dark:text-cyan-100"
            : "border-transparent text-slate-700 hover:bg-slate-100/80 dark:text-slate-300 dark:hover:bg-slate-800/50",
        )}
      >
        {isEditing ? (
          <input
            type="text"
            value={editingTitle}
            autoFocus
            onChange={(e) => setEditingTitle(e.target.value)}
            onBlur={() => {
              void commitRename(conv.id);
            }}
            {...bindImeCompositionHandlers(renameImeRef.current)}
            onKeyDown={(e) => {
              if (isImeComposingKeyEvent(e, renameImeRef.current)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                void commitRename(conv.id);
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setEditingConvId(null);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full text-xs bg-white dark:bg-slate-900 border border-cyan-500/50 rounded px-1.5 py-0.5 outline-hidden"
            aria-label="编辑会话标题"
          />
        ) : (
          <>
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {conv.pinned ? (
                <svg
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className="h-3 w-3 shrink-0 text-cyan-600 dark:text-cyan-400"
                  aria-label="已置顶"
                >
                  <path d="M9.828 1.172a1 1 0 0 1 1.414 0l3.586 3.586a1 1 0 0 1-.464 1.678l-2.36.59-2.121 2.121.353 2.122a.75.75 0 0 1-1.27.646L6.707 9.654 3.354 13.007a.5.5 0 0 1-.708-.707l3.354-3.354-2.261-2.261a.75.75 0 0 1 .646-1.27l2.122.353 2.121-2.121.59-2.36a1 1 0 0 1 .611-.115Z" />
                </svg>
              ) : null}
              <span
                className="text-xs font-medium truncate flex-1"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setEditingConvId(conv.id);
                  setEditingTitle(conv.title);
                }}
              >
                {conv.title}
              </span>
              {replyLabel ? (
                <span className="shrink-0 rounded border border-slate-200/80 bg-slate-100/80 px-1 py-0.5 font-mono text-[9px] leading-none text-slate-500 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-400">
                  {replyLabel}
                </span>
              ) : null}
              {isSearching && conv.archived ? (
                <span className="shrink-0 rounded bg-slate-200/80 dark:bg-slate-700/80 px-1 py-0.5 text-[9px] text-slate-500 dark:text-slate-300">
                  已归档
                </span>
              ) : null}
            </div>

            {/* Relative age shown by default; swaps cleanly to hover controls */}
            {relativeAge ? (
              <span
                data-testid="conversation-relative-age"
                className={cn(
                  "inline-flex h-6 min-w-6 shrink-0 items-center justify-end text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500",
                  isMenuOpen ? "hidden" : "group-hover/conv:hidden group-focus-within/conv:hidden",
                )}
              >
                {relativeAge}
              </span>
            ) : null}

            {/* Hover action toolbar: More */}
            <div
              data-testid="conversation-hover-actions"
              data-conv-menu-root
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "relative shrink-0 items-center",
                isMenuOpen ? "flex" : "hidden group-hover/conv:flex group-focus-within/conv:flex",
              )}
            >
              <button
                type="button"
                onClick={(event) => {
                  if (isMenuOpen) {
                    setOpenMenuState(null);
                    return;
                  }
                  const rect = event.currentTarget.getBoundingClientRect();
                  const menuWidth = 208;
                  const estimatedMenuHeight = estimateConversationMenuHeight(
                    onMoveConversationToProject ? projects.length : 0,
                  );
                  const left = Math.max(
                    12,
                    Math.min(rect.left, window.innerWidth - menuWidth - 12),
                  );
                  const openUpward = rect.bottom + estimatedMenuHeight > window.innerHeight - 12;
                  const top = openUpward
                    ? Math.max(12, rect.top - estimatedMenuHeight - 4)
                    : Math.min(window.innerHeight - estimatedMenuHeight - 12, rect.bottom + 4);
                  setOpenMenuState({ convId: conv.id, top, left });
                }}
                className={cn(
                  "inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/80 dark:hover:text-slate-100 transition-colors cursor-pointer",
                  isMenuOpen && "bg-slate-200/90 text-slate-900 dark:bg-slate-700 dark:text-white",
                )}
                title="更多会话操作"
                aria-label="更多会话操作"
                aria-expanded={isMenuOpen}
              >
                <svg
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className="h-3.5 w-3.5"
                  aria-hidden="true"
                >
                  <circle cx="8" cy="3.25" r="1.2" />
                  <circle cx="8" cy="8" r="1.2" />
                  <circle cx="8" cy="12.75" r="1.2" />
                </svg>
              </button>

              {isMenuOpen && openMenuState ? (
                <ConversationActionMenu
                  conv={conv}
                  projects={projects}
                  position={{ top: openMenuState.top, left: openMenuState.left }}
                  isCopied={isCopied}
                  onClose={() => setOpenMenuState(null)}
                  onTogglePin={onTogglePin}
                  onToggleArchive={onToggleArchive}
                  onMoveConversationToProject={onMoveConversationToProject}
                  onCopyId={handleCopyId}
                  onStartRename={(targetConv) => {
                    setEditingConvId(targetConv.id);
                    setEditingTitle(targetConv.title);
                  }}
                  onRequestDelete={(targetConv) => setPendingDeleteConv(targetConv)}
                />
              ) : null}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      <aside
        ref={sidebarRef}
        className="relative border-r flex flex-col shrink-0 select-none bg-slate-50/50 dark:bg-slate-900/30 backdrop-blur-xs"
        style={{ width: `${sidebarWidth}px`, borderColor: "var(--shell-border)" }}
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整历史会话列表宽度"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="拖动调整宽度，双击恢复默认"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            dragStateRef.current = { startX: event.clientX, startWidth: sidebarWidth };
            setIsResizing(true);
          }}
          onDoubleClick={() => persistSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 24 : 12;
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              persistSidebarWidth(sidebarWidth - step);
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              persistSidebarWidth(sidebarWidth + step);
            }
          }}
          className="group absolute -right-1 top-0 bottom-0 z-20 w-2 cursor-col-resize touch-none select-none focus:outline-hidden"
        >
          <div
            className={cn(
              "mx-auto h-full w-0.5 transition-colors",
              isResizing
                ? "bg-cyan-500"
                : "bg-transparent group-hover:bg-cyan-400/70 group-focus-visible:bg-cyan-500",
            )}
          />
        </div>
        <div className="p-3 border-b space-y-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={onNewChat}
              className="flex-1 h-8 text-xs font-medium gap-1.5 shadow-xs"
            >
              <span className="text-sm leading-none">+</span>
              新对话
            </Button>
            {onCreateProject ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onCreateProject}
                className="h-8 px-2.5 text-xs font-medium gap-1 shrink-0"
                title="新建独立项目（单独设置提示词并归档同类期权思路）"
              >
                <span>+</span>
                <span>项目</span>
              </Button>
            ) : null}
          </div>

          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                projects.length > 0 ? "按标题、项目或会话 ID 查询..." : "按标题或会话 ID 查询..."
              }
              aria-label="按标题或会话 ID 查询"
              className="w-full h-7 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-950/60 pl-2.5 pr-6 text-[11px] text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-hidden focus:border-cyan-500/60"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="清空查询"
              >
                ✕
              </button>
            ) : null}
          </div>
        </div>

        <div
          onScroll={() => {
            if (openMenuState) setOpenMenuState(null);
          }}
          className="flex-1 overflow-y-auto p-2 space-y-1"
        >
          {conversations.length === 0 && projects.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">暂无历史会话</div>
          ) : isSearching ? (
            matchedConversations.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                未找到匹配标题或 ID 的会话
              </div>
            ) : (
              matchedConversations.map((conv) => renderConversationRow(conv))
            )
          ) : (
            <>
              {projects.length > 0 ? (
                <div className="space-y-2">
                  {projectGroups.map(({ project, conversations: projectConvs }) => (
                    <ProjectSidebarGroup
                      key={project.id}
                      project={project}
                      conversations={projectConvs}
                      activeConversationId={activeConversationId}
                      activeProjectId={activeProjectId}
                      isCollapsed={Boolean(collapsedProjects[project.id])}
                      isExpandedLimit={Boolean(expandedProjectLimits[project.id])}
                      onToggleCollapse={() =>
                        setCollapsedProjects((prev) => ({
                          ...prev,
                          [project.id]: !prev[project.id],
                        }))
                      }
                      onToggleLimit={(expanded) =>
                        setExpandedProjectLimits((prev) => ({
                          ...prev,
                          [project.id]: expanded,
                        }))
                      }
                      onNewChatInProject={onNewChatInProject}
                      onEditProject={onEditProject}
                      renderConversationRow={renderConversationRow}
                    />
                  ))}

                  {ungroupedConversations.length > 0 || onNewChatInProject ? (
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/70 space-y-1">
                      <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-slate-400">
                        <span>自由对话（仅系统提示词）</span>
                        {onNewChatInProject ? (
                          <button
                            type="button"
                            onClick={() => onNewChatInProject(null)}
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-xs text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            title="新建无项目归属的自由对话（仅使用系统提示词）"
                            aria-label="新建自由对话"
                          >
                            +
                          </button>
                        ) : null}
                      </div>
                      {ungroupedConversations.length > 0 ? (
                        ungroupedConversations.map((conv) => renderConversationRow(conv))
                      ) : (
                        <div className="px-2.5 py-1 text-[11px] text-slate-400">暂无自由对话</div>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : activeConversations.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400">暂无活跃会话</div>
              ) : (
                activeConversations.map((conv) => renderConversationRow(conv))
              )}

              {archivedConversations.length > 0 ? (
                <div className="pt-2 mt-2 border-t border-slate-200/70 dark:border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => setShowArchived((prev) => !prev)}
                    className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 cursor-pointer"
                  >
                    <span>已归档 ({archivedConversations.length})</span>
                    <span>{showArchived ? "▾" : "▸"}</span>
                  </button>
                  {showArchived ? (
                    <div className="mt-1 space-y-1">
                      {archivedConversations.map((conv) => renderConversationRow(conv))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </aside>

      <DeleteConversationConfirmDialog
        conversation={pendingDeleteConv}
        deleting={deletingConv}
        onCancel={() => {
          if (!deletingConv) setPendingDeleteConv(null);
        }}
        onConfirm={(id) => {
          void (async () => {
            setDeletingConv(true);
            try {
              await onDeleteConversation(id);
              setPendingDeleteConv(null);
            } finally {
              setDeletingConv(false);
            }
          })();
        }}
      />
    </>
  );
}
