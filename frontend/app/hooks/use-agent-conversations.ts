import { useCallback, useEffect, useRef, useState } from "react";
import { type RunStatus, type UIItem } from "~/types/agent";
import { DEFAULT_AGENT_MODEL_ID } from "~/utils/agent-model-config";
import { applyAgentEventToUIItems, restoreConversationItems } from "~/utils/agent-strategy-parser";

const CONVERSATION_STORAGE_KEY = "agent-conversation-id";
const MAX_MESSAGE_LENGTH = 20000;

interface UseAgentConversationsOptions {
  hasElectron: boolean;
  cli: AgentCli;
  canSend: boolean;
  effort: string;
  modelId?: string;
  ibkrMcpEnabled: boolean;
  enabledConnectors?: Record<AgentConnectorId, boolean>;
  onBeforeSubmit: () => void;
  onResetComposer: () => void;
}

/**
 * Manages Agent Chat conversation history, active session switching,
 * Electron IPC event streaming, run cancellation, and message submission.
 */
export function useAgentConversations({
  hasElectron,
  cli,
  canSend,
  effort,
  modelId,
  ibkrMcpEnabled,
  enabledConnectors,
  onBeforeSubmit,
  onResetComposer,
}: UseAgentConversationsOptions) {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const selectRequestSeqRef = useRef(0);
  const setActiveConversation = useCallback((id: string | null) => {
    activeConversationIdRef.current = id;
    setConversationId(id);
  }, []);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [projects, setProjects] = useState<AgentProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  const setActiveProject = useCallback((id: string | null) => {
    activeProjectIdRef.current = id;
    setActiveProjectId(id);
  }, []);
  const [items, setItems] = useState<UIItem[]>([]);
  const [runStatus, setRunStatus] = useState<RunStatus | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingRestore = useRef(false);
  const pendingComposerResetRef = useRef(false);

  const onBeforeSubmitRef = useRef(onBeforeSubmit);
  const onResetComposerRef = useRef(onResetComposer);
  useEffect(() => {
    onBeforeSubmitRef.current = onBeforeSubmit;
    onResetComposerRef.current = onResetComposer;
  }, [onBeforeSubmit, onResetComposer]);

  const refreshConversations = useCallback(async () => {
    if (!window.electronAPI?.agent?.listConversations) return;
    try {
      const list = await window.electronAPI.agent.listConversations();
      setConversations(list || []);
    } catch {
      // ignore
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    if (!window.electronAPI?.agent?.listProjects) return [];
    try {
      const list = await window.electronAPI.agent.listProjects();
      setProjects(list || []);
      return list || [];
    } catch {
      return [];
    }
  }, []);

  const selectConversation = useCallback(
    async (id: string) => {
      if (!window.electronAPI?.agent?.getConversation) return;
      const requestSeq = ++selectRequestSeqRef.current;
      try {
        const conv = await window.electronAPI.agent.getConversation(id);
        if (requestSeq !== selectRequestSeqRef.current) return;
        if (conv) {
          setActiveConversation(conv.conversationId);
          setActiveProject(conv.projectId ?? null);
          sessionStorage.setItem(CONVERSATION_STORAGE_KEY, conv.conversationId);
          setItems(restoreConversationItems(conv.events || [], conv.activeRun));
          onResetComposerRef.current();
          const isRunning = conv.activeRun?.status === "running";
          setActiveRunId(isRunning ? conv.activeRun!.runId : null);
          setRunStatus(isRunning ? "running" : null);
          setError(null);
        }
      } catch (err) {
        if (requestSeq !== selectRequestSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [setActiveConversation, setActiveProject],
  );

  const handleNewChat = useCallback(
    async (explicitProjectId?: string | null) => {
      if (!window.electronAPI?.agent) return;
      const targetProjectId =
        explicitProjectId === undefined ? activeProjectIdRef.current : (explicitProjectId ?? null);
      const requestSeq = ++selectRequestSeqRef.current;
      try {
        const res = await window.electronAPI.agent.createConversation({
          title: "New Chat",
          projectId: targetProjectId,
        });
        if (requestSeq !== selectRequestSeqRef.current) return;
        setActiveConversation(res.conversationId);
        setActiveProject(res.projectId ?? targetProjectId ?? null);
        setItems([]);
        onResetComposerRef.current();
        setActiveRunId(null);
        setRunStatus(null);
        setError(null);
        sessionStorage.setItem(CONVERSATION_STORAGE_KEY, res.conversationId);
        await refreshConversations();
      } catch (err) {
        if (requestSeq !== selectRequestSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshConversations, setActiveConversation, setActiveProject],
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      if (!window.electronAPI?.agent) return;
      try {
        await window.electronAPI.agent.deleteConversation(id);
        const list = await window.electronAPI.agent.listConversations();
        setConversations(list || []);

        if ((activeConversationIdRef.current ?? conversationId) === id) {
          const next = list?.find((c) => !c.archived) || list?.[0];
          if (next) {
            await selectConversation(next.id);
          } else {
            await handleNewChat();
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [conversationId, handleNewChat, selectConversation],
  );

  const handleRenameConversation = useCallback(
    async (id: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || !window.electronAPI?.agent?.updateConversation) return;
      try {
        await window.electronAPI.agent.updateConversation(id, { title: trimmed });
        await refreshConversations();
      } catch (err) {
        console.error("Failed to update title:", err);
      }
    },
    [refreshConversations],
  );

  const handleTogglePin = useCallback(
    async (conv: ConversationSummary) => {
      if (!window.electronAPI?.agent?.updateConversation) return;
      try {
        await window.electronAPI.agent.updateConversation(conv.id, { pinned: !conv.pinned });
        await refreshConversations();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshConversations],
  );

  const handleToggleArchive = useCallback(
    async (conv: ConversationSummary) => {
      if (!window.electronAPI?.agent?.updateConversation) return;
      try {
        await window.electronAPI.agent.updateConversation(conv.id, { archived: !conv.archived });
        await refreshConversations();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshConversations],
  );

  const handleMoveConversationToProject = useCallback(
    async (convId: string, targetProjectId: string | null) => {
      if (!window.electronAPI?.agent?.updateConversation) return;
      try {
        await window.electronAPI.agent.updateConversation(convId, { projectId: targetProjectId });
        if (activeConversationIdRef.current === convId) {
          setActiveProject(targetProjectId);
        }
        await refreshConversations();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshConversations, setActiveProject],
  );

  const handleCreateProject = useCallback(
    async (payload: { name: string; icon: string; prompt: string }) => {
      if (!window.electronAPI?.agent?.createProject) {
        throw new Error("当前环境不支持新建项目");
      }
      const created = await window.electronAPI.agent.createProject(payload);
      await refreshProjects();
      await handleNewChat(created.id);
      return created;
    },
    [handleNewChat, refreshProjects],
  );

  const handleUpdateProject = useCallback(
    async (projectId: string, payload: AgentProjectPayload) => {
      if (!window.electronAPI?.agent?.updateProject) {
        throw new Error("当前环境不支持更新项目");
      }
      const updated = await window.electronAPI.agent.updateProject(projectId, payload);
      await refreshProjects();
      return updated;
    },
    [refreshProjects],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      if (!window.electronAPI?.agent?.deleteProject) {
        throw new Error("当前环境不支持删除项目");
      }
      const ok = await window.electronAPI.agent.deleteProject(projectId);
      if (activeProjectIdRef.current === projectId) {
        setActiveProject(null);
      }
      await Promise.all([refreshProjects(), refreshConversations()]);
      return ok;
    },
    [refreshConversations, refreshProjects, setActiveProject],
  );

  const handleStopRun = useCallback(async () => {
    if (!activeRunId || !window.electronAPI?.agent?.stopRun) return;
    try {
      await window.electronAPI.agent.stopRun(activeRunId);
      setRunStatus("cancelled");
    } catch (err) {
      console.error("Failed to stop run:", err);
    }
  }, [activeRunId]);

  // Init: restore or create initial conversation, then subscribe to IPC events
  useEffect(() => {
    if (!hasElectron) return;
    let cancelled = false;
    let unsub: (() => void) | null = null;

    void (async () => {
      try {
        const [list] = await Promise.all([
          window.electronAPI!.agent.listConversations(),
          refreshProjects(),
        ]);
        if (cancelled) return;
        setConversations(list || []);

        unsub = window.electronAPI!.agent.onAgentEvent((event) => {
          if (
            event.type === "run_status" &&
            (event.status === "done" || event.status === "error")
          ) {
            void refreshConversations();
          }
          if (event.conversationId && event.conversationId !== activeConversationIdRef.current) {
            return;
          }
          setItems((prev) => applyAgentEventToUIItems(prev, event));
          if (event.type === "run_status") {
            setRunStatus(event.status);
            if (event.status === "running") {
              if (event.runId) {
                setActiveRunId(event.runId);
              }
              if (pendingComposerResetRef.current) {
                pendingComposerResetRef.current = false;
                onResetComposerRef.current();
              }
            }
            if (
              event.status === "done" ||
              event.status === "error" ||
              event.status === "cancelled"
            ) {
              setActiveRunId(null);
            }
            if (event.status === "error" && event.error) {
              setError(event.error);
            }
          }
        });

        if (!pendingRestore.current) {
          pendingRestore.current = true;
          const savedId = sessionStorage.getItem(CONVERSATION_STORAGE_KEY);
          if (savedId && list?.some((c) => c.id === savedId)) {
            await selectConversation(savedId);
          } else if (list && list.length > 0) {
            await selectConversation(list[0].id);
          } else {
            await handleNewChat();
          }
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [hasElectron, handleNewChat, refreshConversations, selectConversation]);

  const submitMessage = useCallback(
    async (rawText: string, clearComposer = false): Promise<boolean> => {
      const text = rawText.trim();
      if (!text || !hasElectron || !canSend || runStatus === "running") return false;
      if (text.length > MAX_MESSAGE_LENGTH) {
        setError("发送内容过长（包含引用后超过 20,000 字符上限），请精简后重试。");
        return false;
      }
      onBeforeSubmitRef.current();

      let currentConvId = activeConversationIdRef.current ?? conversationId;
      if (!currentConvId && window.electronAPI?.agent) {
        const requestSeq = ++selectRequestSeqRef.current;
        try {
          const fallbackProjectId = activeProjectIdRef.current ?? null;
          const res = await window.electronAPI.agent.createConversation({
            title: "New Chat",
            projectId: fallbackProjectId,
          });
          if (requestSeq !== selectRequestSeqRef.current) return false;
          currentConvId = res.conversationId;
          setActiveConversation(currentConvId);
          setActiveProject(res.projectId ?? fallbackProjectId);
          sessionStorage.setItem(CONVERSATION_STORAGE_KEY, currentConvId);
          void refreshConversations();
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          return false;
        }
      }
      if (!currentConvId) return false;
      activeConversationIdRef.current = currentConvId;

      setError(null);
      setRunStatus("running");
      pendingComposerResetRef.current = clearComposer;
      try {
        const result = await window.electronAPI!.agent.sendMessage(currentConvId, text, {
          cli,
          effort: effort || undefined,
          model: modelId || (cli === "agy" ? DEFAULT_AGENT_MODEL_ID : undefined),
          connectors: {
            ibkrMcp: enabledConnectors?.ibkrMcp ?? ibkrMcpEnabled,
            longbridgeMcp: Boolean(enabledConnectors?.longbridgeMcp),
            robinhoodMcp: Boolean(enabledConnectors?.robinhoodMcp),
          },
        });
        if ("cancelled" in result) {
          pendingComposerResetRef.current = false;
          if (activeConversationIdRef.current === currentConvId) setRunStatus(null);
          return false;
        }
        if (pendingComposerResetRef.current) {
          pendingComposerResetRef.current = false;
          onResetComposerRef.current();
        }
        if (activeConversationIdRef.current === currentConvId) {
          setActiveRunId(result.runId);
        }
        void refreshConversations();
        return true;
      } catch (err) {
        pendingComposerResetRef.current = false;
        if (activeConversationIdRef.current === currentConvId) {
          setError(err instanceof Error ? err.message : String(err));
          setRunStatus("error");
        }
        return false;
      }
    },
    [
      canSend,
      cli,
      conversationId,
      effort,
      enabledConnectors,
      hasElectron,
      ibkrMcpEnabled,
      modelId,
      refreshConversations,
      runStatus,
      setActiveConversation,
      setActiveProject,
    ],
  );

  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;

  return {
    conversationId,
    conversations,
    projects,
    activeProjectId,
    activeProject,
    items,
    runStatus,
    isRunning: runStatus === "running",
    error,
    setError,
    selectConversation,
    handleNewChat,
    handleDeleteConversation,
    handleRenameConversation,
    handleTogglePin,
    handleToggleArchive,
    handleMoveConversationToProject,
    handleCreateProject,
    handleUpdateProject,
    handleDeleteProject,
    handleStopRun,
    submitMessage,
  };
}
