import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_PROJECT_PROMPT_TEXT,
  DEFAULT_SYSTEM_PROMPT_TEXT,
} from "~/components/agent/project-prompt-modal";
import { isCliUpdateResult, useMoomooCli } from "~/hooks/use-moomoo-cli";
import {
  AGENT_EFFORT_STORAGE_KEY,
  AGENT_MODEL_STORAGE_KEY,
  DEFAULT_AGENT_EFFORT,
  DEFAULT_AGENT_MODEL_ID,
  normalizeAgentEffort,
  normalizeAgentModelId,
} from "~/utils/agent-model-config";

const IBKR_CONNECTOR_STORAGE_KEY = "agent_connector_ibkr_mcp";

/**
 * Manages Electron agent runtime detection, reasoning effort preference,
 * IBKR MCP connector state/authorization/tools, CLI update checks, and project prompt state.
 */
export function useAgentRuntime() {
  const [hasElectron, setHasElectron] = useState(false);
  const [agentStatus, setAgentStatus] = useState<AgentRuntimeStatus | null>(null);

  // Reasoning effort & Agy model state (restored from localStorage post-mount for SSR parity)
  const [effort, setEffort] = useState<AgentReasoningEffort>(DEFAULT_AGENT_EFFORT);
  const [agyModelId, setAgyModelId] = useState<string>(DEFAULT_AGENT_MODEL_ID);

  // Connectors state (e.g. IBKR MCP; restored from localStorage post-mount for SSR parity)
  const [ibkrMcpEnabled, setIbkrMcpEnabled] = useState<boolean>(false);
  const [connectorsState, setConnectorsState] = useState<AgentConnectorsState | null>(null);
  const [isConnectorMenuOpen, setIsConnectorMenuOpen] = useState(false);
  const [connectorSaving, setConnectorSaving] = useState(false);
  const [connectorAuthorizing, setConnectorAuthorizing] = useState(false);
  const [connectorError, setConnectorError] = useState<string | null>(null);
  const [ibkrMcpTools, setIbkrMcpTools] = useState<IbMcpToolInfo[]>([]);
  const [ibkrMcpToolsLoading, setIbkrMcpToolsLoading] = useState(false);
  const [ibkrMcpToolsFetched, setIbkrMcpToolsFetched] = useState(false);
  const {
    moomooStatus,
    moomooChecking,
    moomooUpdating,
    moomooLoggingIn,
    moomooError,
    moomooUpdateResult,
    refreshMoomooStatus,
    handleUpdateMoomooCli,
    handleLoginMoomooCli,
  } = useMoomooCli();
  const moomooAutoChecked = useRef(false);

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResults, setUpdateResults] = useState<
    Partial<Record<AgentCli, AgentCliUpdateResult>>
  >({});

  // System prompt & legacy project prompt modal state
  const [isSystemPromptOpen, setIsSystemPromptOpen] = useState(false);
  const [systemPromptState, setSystemPromptState] = useState<AgentProjectPrompt>({
    prompt: DEFAULT_SYSTEM_PROMPT_TEXT,
    defaultPrompt: DEFAULT_SYSTEM_PROMPT_TEXT,
    updatedAt: null,
    isDefault: true,
    starredSymbols: [],
  });
  const [isProjectPromptOpen, setIsProjectPromptOpen] = useState(false);
  const [projectPromptState, setProjectPromptState] = useState<AgentProjectPrompt>({
    prompt: DEFAULT_PROJECT_PROMPT_TEXT,
    defaultPrompt: DEFAULT_PROJECT_PROMPT_TEXT,
    updatedAt: null,
    isDefault: true,
    starredSymbols: [],
  });

  // Detect Electron and restore persisted UI preferences after mount to prevent SSR hydration mismatches
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.electronAPI?.agent) {
      setHasElectron(true);
    }
    const savedEffort = localStorage.getItem(AGENT_EFFORT_STORAGE_KEY);
    if (savedEffort) {
      const normalized = normalizeAgentEffort(savedEffort);
      if (savedEffort !== normalized) {
        localStorage.setItem(AGENT_EFFORT_STORAGE_KEY, normalized);
      }
      setEffort(normalized);
    }
    const savedModel = localStorage.getItem(AGENT_MODEL_STORAGE_KEY);
    if (savedModel) {
      const normalizedModel = normalizeAgentModelId(savedModel);
      if (savedModel !== normalizedModel) {
        localStorage.setItem(AGENT_MODEL_STORAGE_KEY, normalizedModel);
      }
      setAgyModelId(normalizedModel);
    }
    if (localStorage.getItem(IBKR_CONNECTOR_STORAGE_KEY) === "true") {
      setIbkrMcpEnabled(true);
    }
  }, []);

  const handleSelectEffort = useCallback((level: AgentReasoningEffort) => {
    setEffort(level);
    if (typeof window !== "undefined") {
      localStorage.setItem(AGENT_EFFORT_STORAGE_KEY, level);
    }
  }, []);

  const handleSelectAgyModel = useCallback((modelId: string) => {
    const normalized = normalizeAgentModelId(modelId);
    setAgyModelId(normalized);
    if (typeof window !== "undefined") {
      localStorage.setItem(AGENT_MODEL_STORAGE_KEY, normalized);
    }
  }, []);

  const refreshConnectors = useCallback(async () => {
    if (!window.electronAPI?.agent?.getConnectors) return;
    try {
      const state = await window.electronAPI.agent.getConnectors();
      setConnectorsState(state);
      const nextEnabled = Boolean(state?.ibkrMcp?.enabled);
      setIbkrMcpEnabled(nextEnabled);
      if (typeof window !== "undefined") {
        localStorage.setItem(IBKR_CONNECTOR_STORAGE_KEY, String(nextEnabled));
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!window.electronAPI?.agent?.getStatus) return;
    try {
      const status = await window.electronAPI.agent.getStatus();
      setAgentStatus(status);
      if (status?.connectors) {
        setConnectorsState(status.connectors);
        const nextEnabled = Boolean(status.connectors.ibkrMcp?.enabled);
        setIbkrMcpEnabled(nextEnabled);
        if (typeof window !== "undefined") {
          localStorage.setItem(IBKR_CONNECTOR_STORAGE_KEY, String(nextEnabled));
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshSystemPrompt = useCallback(async () => {
    if (!window.electronAPI?.agent?.getSystemPrompt) return;
    try {
      const nextPrompt = await window.electronAPI.agent.getSystemPrompt();
      if (nextPrompt && typeof nextPrompt.prompt === "string") {
        setSystemPromptState(nextPrompt);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSaveSystemPrompt = useCallback(async (promptText: string) => {
    if (!window.electronAPI?.agent?.saveSystemPrompt) {
      throw new Error("当前环境不支持保存系统提示词");
    }
    const saved = await window.electronAPI.agent.saveSystemPrompt(promptText);
    setSystemPromptState(saved);
  }, []);

  const openSystemPrompt = useCallback(() => {
    void refreshSystemPrompt();
    setIsSystemPromptOpen(true);
  }, [refreshSystemPrompt]);

  const refreshProjectPrompt = useCallback(async () => {
    if (!window.electronAPI?.agent?.getProjectPrompt) return;
    try {
      const nextPrompt = await window.electronAPI.agent.getProjectPrompt();
      if (nextPrompt && typeof nextPrompt.prompt === "string") {
        setProjectPromptState(nextPrompt);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleSaveProjectPrompt = useCallback(async (promptText: string) => {
    if (!window.electronAPI?.agent?.saveProjectPrompt) {
      throw new Error("当前环境不支持保存项目提示词");
    }
    const saved = await window.electronAPI.agent.saveProjectPrompt(promptText);
    setProjectPromptState(saved);
  }, []);

  const openProjectPrompt = useCallback(() => {
    void refreshProjectPrompt();
    setIsProjectPromptOpen(true);
  }, [refreshProjectPrompt]);

  useEffect(() => {
    if (hasElectron) {
      void refreshStatus();
      void refreshSystemPrompt();
      void refreshProjectPrompt();
      void refreshMoomooStatus(false);
    }
  }, [hasElectron, refreshMoomooStatus, refreshProjectPrompt, refreshStatus, refreshSystemPrompt]);

  const refreshIbkrMcpTools = useCallback(async (forceRefresh = false) => {
    if (!window.electronAPI?.ib?.listMcpTools) return;
    setIbkrMcpToolsLoading(true);
    try {
      const res = await window.electronAPI.ib.listMcpTools({ forceRefresh });
      if (res?.ok && Array.isArray(res.tools)) {
        setIbkrMcpTools(res.tools);
        setConnectorError(null);
      } else {
        setIbkrMcpTools([]);
        if (res?.error) {
          setConnectorError(res.error);
        }
      }
    } catch (err) {
      setIbkrMcpTools([]);
      setConnectorError(err instanceof Error ? err.message : String(err));
    } finally {
      setIbkrMcpToolsFetched(true);
      setIbkrMcpToolsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      isConnectorMenuOpen &&
      hasElectron &&
      ibkrMcpEnabled &&
      connectorsState?.ibkrMcp?.auth?.connected &&
      !ibkrMcpToolsFetched &&
      !ibkrMcpToolsLoading
    ) {
      void refreshIbkrMcpTools(false);
    }
  }, [
    connectorsState?.ibkrMcp?.auth?.connected,
    hasElectron,
    ibkrMcpEnabled,
    ibkrMcpToolsFetched,
    ibkrMcpToolsLoading,
    isConnectorMenuOpen,
    refreshIbkrMcpTools,
  ]);

  useEffect(() => {
    if (!isConnectorMenuOpen) {
      moomooAutoChecked.current = false;
      return;
    }
    if (
      hasElectron &&
      !moomooAutoChecked.current &&
      !moomooChecking &&
      (!moomooStatus || (moomooStatus.installed && moomooStatus.apiReachable === null))
    ) {
      moomooAutoChecked.current = true;
      void refreshMoomooStatus(true);
    }
  }, [
    hasElectron,
    isConnectorMenuOpen,
    moomooChecking,
    moomooError,
    moomooStatus,
    refreshMoomooStatus,
  ]);

  const handleToggleIbkrConnector = useCallback(async (nextEnabled: boolean) => {
    setConnectorError(null);
    setIbkrMcpEnabled(nextEnabled);
    if (!nextEnabled) {
      setIbkrMcpTools([]);
      setIbkrMcpToolsFetched(false);
    }
    if (typeof window !== "undefined") {
      localStorage.setItem(IBKR_CONNECTOR_STORAGE_KEY, String(nextEnabled));
    }
    if (!window.electronAPI?.agent?.setConnector) return;
    setConnectorSaving(true);
    try {
      const updated = await window.electronAPI.agent.setConnector({
        id: "ibkrMcp",
        enabled: nextEnabled,
      });
      setConnectorsState(updated);
      setIbkrMcpEnabled(Boolean(updated?.ibkrMcp?.enabled));
    } catch (err) {
      setIbkrMcpEnabled(!nextEnabled);
      setConnectorError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectorSaving(false);
    }
  }, []);

  const handleAuthorizeIbkrConnector = useCallback(async () => {
    if (!window.electronAPI?.ib?.authorizeMcp) return;
    setConnectorError(null);
    setConnectorAuthorizing(true);
    try {
      const res = await window.electronAPI.ib.authorizeMcp();
      if (!res?.ok) {
        setConnectorError(res?.error || "IBKR MCP 授权失败，请重试。");
      }
      await refreshConnectors();
    } catch (err) {
      setConnectorError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectorAuthorizing(false);
    }
  }, [refreshConnectors]);

  const handleCheckCliUpdate = useCallback(
    async (cli: AgentCli, version: string | null, recheck: () => Promise<void>) => {
      const api = window.electronAPI?.agent;
      const checkUpdate = cli === "codex" ? api?.checkCodexUpdate : api?.checkAgyUpdate;
      setCheckingUpdate(true);
      try {
        if (!checkUpdate) throw new Error("桌面端更新检查尚不可用，请重启应用。");
        const result = await checkUpdate();
        if (!isCliUpdateResult(result)) throw new Error("CLI 返回了无效的更新状态。");
        setUpdateResults((current) => ({ ...current, [cli]: result }));
        await recheck();
      } catch (error) {
        setUpdateResults((current) => ({
          ...current,
          [cli]: {
            ok: false,
            previousVersion: version,
            currentVersion: version,
            updated: false,
            upToDate: false,
            message: error instanceof Error ? error.message : String(error),
          },
        }));
      } finally {
        setCheckingUpdate(false);
      }
    },
    [],
  );

  return {
    hasElectron,
    agentStatus,
    effort,
    agyModelId,
    handleSelectEffort,
    handleSelectAgyModel,
    ibkrMcpEnabled,
    connectorsState,
    isConnectorMenuOpen,
    setIsConnectorMenuOpen,
    connectorSaving,
    connectorAuthorizing,
    connectorError,
    ibkrMcpTools,
    ibkrMcpToolsLoading,
    moomooStatus,
    moomooChecking,
    moomooUpdating,
    moomooLoggingIn,
    moomooError,
    moomooUpdateResult,
    checkingUpdate,
    updateResults,
    isSystemPromptOpen,
    setIsSystemPromptOpen,
    systemPromptState,
    isProjectPromptOpen,
    setIsProjectPromptOpen,
    projectPromptState,
    refreshStatus,
    refreshConnectors,
    refreshMoomooStatus,
    handleUpdateMoomooCli,
    handleLoginMoomooCli,
    refreshIbkrMcpTools,
    handleToggleIbkrConnector,
    handleAuthorizeIbkrConnector,
    handleCheckCliUpdate,
    handleSaveSystemPrompt,
    openSystemPrompt,
    handleSaveProjectPrompt,
    openProjectPrompt,
  };
}
