import { createPortal } from "react-dom";

/**
 * Estimates floating menu height including the project-assignment picker so
 * viewport flip positioning avoids clipping near the bottom edge.
 */
export function estimateConversationMenuHeight(projectCount: number): number {
  const baseHeight = 268;
  if (projectCount <= 0) return baseHeight;
  const projectListHeight = Math.min(128, projectCount * 30);
  return baseHeight + 70 + projectListHeight;
}

interface ConversationActionMenuProps {
  conv: ConversationSummary;
  projects: AgentProject[];
  position: { top: number; left: number };
  isCopied: boolean;
  onClose: () => void;
  onTogglePin: (conv: ConversationSummary) => Promise<void> | void;
  onToggleArchive: (conv: ConversationSummary) => Promise<void> | void;
  onMoveConversationToProject?: (
    convId: string,
    targetProjectId: string | null,
  ) => Promise<void> | void;
  onCopyId: (value: string, key: string) => Promise<void> | void;
  onStartRename: (conv: ConversationSummary) => void;
  onRequestDelete: (conv: ConversationSummary) => void;
}

/**
 * Portal-rendered context action menu for a conversation row, including project reassignment.
 */
export function ConversationActionMenu({
  conv,
  projects,
  position,
  isCopied,
  onClose,
  onTogglePin,
  onToggleArchive,
  onMoveConversationToProject,
  onCopyId,
  onStartRename,
  onRequestDelete,
}: ConversationActionMenuProps) {
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="menu"
      data-conv-menu-root
      onClick={(e) => e.stopPropagation()}
      style={{ top: `${position.top}px`, left: `${position.left}px` }}
      className="fixed z-50 w-52 max-h-[calc(100vh-24px)] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 shadow-xl text-xs"
    >
      <div className="px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 mb-1">
        <div className="text-[10px] text-slate-400">会话 ID</div>
        <div className="font-mono text-[10px] text-slate-600 dark:text-slate-300 truncate">
          {conv.id}
        </div>
      </div>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void onTogglePin(conv);
          onClose();
        }}
        className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
      >
        <span>{conv.pinned ? "取消置顶" : "置顶会话"}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void onToggleArchive(conv);
          onClose();
        }}
        className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
      >
        <span>{conv.archived ? "取消归档" : "归档会话"}</span>
      </button>
      {projects.length > 0 && onMoveConversationToProject ? (
        <>
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <div className="px-2 py-1 text-[10px] text-slate-400">所属项目</div>
          <div className="max-h-32 overflow-y-auto space-y-0.5">
            {projects.map((proj) => {
              const isCurrent = conv.projectId === proj.id;
              return (
                <button
                  key={proj.id}
                  type="button"
                  role="menuitem"
                  disabled={isCurrent}
                  onClick={() => {
                    void onMoveConversationToProject(conv.id, proj.id);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  <span className="truncate">
                    {proj.icon} {proj.name}
                  </span>
                  {isCurrent ? (
                    <span className="text-[10px] text-cyan-600 dark:text-cyan-400 shrink-0">✓</span>
                  ) : null}
                </button>
              );
            })}
            {conv.projectId ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void onMoveConversationToProject(conv.id, null);
                  onClose();
                }}
                className="w-full flex items-center justify-between rounded-lg px-2 py-1 text-left text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
              >
                <span>移出项目（自由对话）</span>
              </button>
            ) : null}
          </div>
        </>
      ) : null}
      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          void onCopyId(conv.id, conv.id);
          onClose();
        }}
        className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
      >
        <span>{isCopied ? "✓ 已复制 Conversation ID" : "复制 Conversation ID"}</span>
      </button>
      {conv.agyConversationId ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            void onCopyId(conv.agyConversationId!, `${conv.id}:agy`);
            onClose();
          }}
          className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <span>复制 Agy UUID</span>
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onStartRename(conv);
        }}
        className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
      >
        <span>重命名</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onRequestDelete(conv);
        }}
        className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
      >
        <span>删除会话</span>
      </button>
    </div>,
    document.body,
  );
}
