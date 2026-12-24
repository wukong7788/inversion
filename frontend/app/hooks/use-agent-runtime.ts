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

const CONNECTOR_STORAGE_KEYS: Record<AgentConnectorId, string> = {
  ibkrMcp: "agent_connector_ibkr_mcp",
  longbridgeMcp: "agent_connector_longbridge_mcp",
  robinhoodMcp: "agent_connector_robinhood_mcp",
};

const CONNECTOR_TO_BROKER_ID: Record<AgentConnectorId, BrokerMcpId> = {
  ibkrMcp: "ibkr",
  longbridgeMcp: "longbridge",
  robinhoodMcp: "robinhood",
};

const DEFAULT_ENABLED_CONNECTORS: Record<AgentConnectorId, boolean> = {
  ibkrMcp: false,
  longbridgeMcp: false,
  robinhoodMcp: false,
};

function persistConnectorsLocal(next: Record<AgentConnectorId, boolean>) {
  if (typeof window === "undefined") return;
  for (const id of Object.keys(CONNECTOR_STORAGE_KEYS) as AgentConnectorId[]) {
    localStorage.setItem(CONNECTOR_STORAGE_KEYS[id], String(Boolean(next[id])));
  }
}

function extractEnabledFromState(
  state: AgentConnectorsState | null | undefined,
): Record<AgentConnectorId, boolean> {
  return {
    ibkrMcp: Boolean(state?.ibkrMcp?.enabled),
    longbridgeMcp: Boolean(state?.longbridgeMcp?.enabled),
    robinhoodMcp: Boolean(state?.robinhoodMcp?.enabled),
  };
}

/**
 * Manages Electron agent runtime detection, reasoning effort preference,
 * multi-broker MCP connector state/authorization/tools, CLI update checks, and project prompt state.
 */
export function useAgentRuntime() {
  const [hasElectron, setHasElectron] = useState(false);
  const [agentStatus, setAgentStatus] = useState<AgentRuntimeStatus | null>(null);

  // Reasoning effort & Agy model state (restored from localStorage post-mount for SSR parity)
  const [effort, setEffort] = useState<AgentReasoningEffort>(DEFAULT_AGENT_EFFORT);
  const [agyModelId, setAgyModelId] = useState<string>(DEFAULT_AGENT_MODEL_ID);

  // Connectors state (restored from localStorage post-mount for SSR parity)
  const [enabledConnectors, setEnabledConnectors] = useState<Record<AgentConnectorId, boolean>>(
    DEFAULT_ENABLED_CONNECTORS,
  );
  const enabledConnectorsRef = useRef<Record<AgentConnectorId, boolean>>(
    DEFAULT_ENABLED_CONNECTORS,
  );
  const [connectorsState, setConnectorsState] = useState<AgentConnectorsState | null>(null);
  const [isConnectorMenuOpen, setIsConnectorMenuOpen] = useState(false);
  const [connectorSaving, setConnectorSaving] = useState(false);
  const [authorizingByConnector, setAuthorizingByConnector] = useState<
    Partial<Record<AgentConnectorId, boolean>>
  >({});
  const [connectorError, setConnectorError] = useState<string | null>(null);
  const [connectorTools, setConnectorTools] = useState<
    Partial<Record<AgentConnectorId, IbMcpToolInfo[]>>
  >({});
  const [connectorToolsLoading, setConnectorToolsLoading] = useState<
    Partial<Record<AgentConnectorId, boolean>>
  >({});
  const [connectorToolsFetched, setConnectorToolsFetched] = useState<
    Partial<Record<AgentConnectorId, boolean>>
  >({});
  const mountedRef = useRef(true);
  const toolsReqSeqRef = useRef<Record<AgentConnectorId, number>>({
    ibkrMcp: 0,
    longbridgeMcp: 0,
    robinhoodMcp: 0,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
    const restored = {
      ibkrMcp: localStorage.getItem(CONNECTOR_STORAGE_KEYS.ibkrMcp) === "true",
      longbridgeMcp: localStorage.getItem(CONNECTOR_STORAGE_KEYS.longbridgeMcp) === "true",
      robinhoodMcp: localStorage.getItem(CONNECTOR_STORAGE_KEYS.robinhoodMcp) === "true",
    };
    enabledConnectorsRef.current = restored;
    setEnabledConnectors(restored);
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
      if (!mountedRef.current) return;
      setConnectorsState(state);
      const next = extractEnabledFromState(state);
      enabledConnectorsRef.current = next;
      setEnabledConnectors(next);
      persistConnectorsLocal(next);
    } catch {
      // ignore
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!window.electronAPI?.agent?.getStatus) return;
    try {
      const status = await window.electronAPI.agent.getStatus();
      if (!mountedRef.current) return;
      setAgentStatus(status);
      if (status?.connectors) {
        setConnectorsState(status.connectors);
        const next = extractEnabledFromState(status.connectors);
        enabledConnectorsRef.current = next;
        setEnabledConnectors(next);
        persistConnectorsLocal(next);
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshSystemPrompt = useCallback(async () => {
    if (!window.electronAPI?.agent?.getSystemPrompt) return;
    try {
      const nextPrompt = await window.electronAPI.agent.getSystemPrompt();
      if (mountedRef.current && nextPrompt && typeof nextPrompt.prompt === "string") {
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
    if (mountedRef.current) setSystemPromptState(saved);
  }, []);

  const openSystemPrompt = useCallback(() => {
    void refreshSystemPrompt();
    setIsSystemPromptOpen(true);
  }, [refreshSystemPrompt]);

  const refreshProjectPrompt = useCallback(async () => {
    if (!window.electronAPI?.agent?.getProjectPrompt) return;
    try {
      const nextPrompt = await window.electronAPI.agent.getProjectPrompt();
      if (mountedRef.current && nextPrompt && typeof nextPrompt.prompt === "string") {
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
    if (mountedRef.current) setProjectPromptState(saved);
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

  const refreshConnectorTools = useCallback(
    async (connectorId: AgentConnectorId, forceRefresh = false) => {
      const brokerId = CONNECTOR_TO_BROKER_ID[connectorId];
      const listFn =
        connectorId === "ibkrMcp"
          ? (opts: { forceRefresh?: boolean }) => window.electronAPI?.ib?.listMcpTools?.(opts)
          : (opts: { forceRefresh?: boolean }) =>
              window.electronAPI?.brokerMcp?.listTools?.(brokerId, { ...opts, allowOrders: true });

      if (!window.electronAPI) return;
      if (connectorId === "ibkrMcp" && !window.electronAPI.ib?.listMcpTools) return;
      if (connectorId !== "ibkrMcp" && !window.electronAPI.brokerMcp?.listTools) return;

      const reqSeq = ++toolsReqSeqRef.current[connectorId];
      setConnectorToolsLoading((prev) => ({ ...prev, [connectorId]: true }));
      try {
        const res = await listFn({ forceRefresh });
        if (
          !mountedRef.current ||
          toolsReqSeqRef.current[connectorId] !== reqSeq ||
          !enabledConnectorsRef.current[connectorId]
        ) {
          return;
        }
        if (res?.ok && Array.isArray(res.tools)) {
          setConnectorTools((prev) => ({ ...prev, [connectorId]: res.tools }));
          setConnectorError(null);
        } else {
          setConnectorTools((prev) => ({ ...prev, [connectorId]: [] }));
          if (res?.error) {
            setConnectorError(res.error);
          }
        }
      } catch (err) {
        if (
          !mountedRef.current ||
          toolsReqSeqRef.current[connectorId] !== reqSeq ||
          !enabledConnectorsRef.current[connectorId]
        ) {
          return;
        }
        setConnectorTools((prev) => ({ ...prev, [connectorId]: [] }));
        setConnectorError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current && toolsReqSeqRef.current[connectorId] === reqSeq) {
          setConnectorToolsFetched((prev) => ({ ...prev, [connectorId]: true }));
          setConnectorToolsLoading((prev) => ({ ...prev, [connectorId]: false }));
        }
      }
    },
    [],
  );

  const refreshIbkrMcpTools = useCallback(
    (forceRefresh = false) => refreshConnectorTools("ibkrMcp", forceRefresh),
    [refreshConnectorTools],
  );

  useEffect(() => {
    if (!isConnectorMenuOpen || !hasElectron) return;
    for (const id of ["ibkrMcp", "longbridgeMcp", "robinhoodMcp"] as AgentConnectorId[]) {
      const enabled = enabledConnectors[id];
      const connected = Boolean(connectorsState?.[id]?.auth?.connected);
      if (enabled && connected && !connectorToolsFetched[id] && !connectorToolsLoading[id]) {
        void refreshConnectorTools(id, false);
      }
    }
  }, [
    connectorToolsFetched,
    connectorToolsLoading,
    connectorsState,
    enabledConnectors,
    hasElectron,
    isConnectorMenuOpen,
    refreshConnectorTools,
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

  const handleToggleConnector = useCallback(
    async (connectorId: AgentConnectorId, nextEnabled: boolean) => {
      setConnectorError(null);
      const optimistic = { ...enabledConnectorsRef.current, [connectorId]: nextEnabled };
      enabledConnectorsRef.current = optimistic;
      setEnabledConnectors(optimistic);
      persistConnectorsLocal(optimistic);

      if (!nextEnabled) {
        toolsReqSeqRef.current[connectorId] += 1;
        setConnectorTools((prev) => ({ ...prev, [connectorId]: [] }));
        setConnectorToolsFetched((prev) => ({ ...prev, [connectorId]: false }));
        setConnectorToolsLoading((prev) => ({ ...prev, [connectorId]: false }));
      }
      if (!window.electronAPI?.agent?.setConnector) return;
      setConnectorSaving(true);
      try {
        const updated = await window.electronAPI.agent.setConnector({
          id: connectorId,
          enabled: nextEnabled,
        });
        if (!mountedRef.current) return;
        setConnectorsState(updated);
        const synced = extractEnabledFromState(updated);
        enabledConnectorsRef.current = synced;
        setEnabledConnectors(synced);
        persistConnectorsLocal(synced);
      } catch (err) {
        if (!mountedRef.current) return;
        const reverted = { ...enabledConnectorsRef.current, [connectorId]: !nextEnabled };
        enabledConnectorsRef.current = reverted;
        setEnabledConnectors(reverted);
        persistConnectorsLocal(reverted);
        setConnectorError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) setConnectorSaving(false);
      }
    },
    [],
  );

  const handleToggleIbkrConnector = useCallback(
    (nextEnabled: boolean) => handleToggleConnector("ibkrMcp", nextEnabled),
    [handleToggleConnector],
  );

  const handleAuthorizeConnector = useCallback(
    async (connectorId: AgentConnectorId) => {
      const brokerId = CONNECTOR_TO_BROKER_ID[connectorId];
      if (connectorId === "ibkrMcp" && !window.electronAPI?.ib?.authorizeMcp) return;
      if (connectorId !== "ibkrMcp" && !window.electronAPI?.brokerMcp?.authorize) return;

      setConnectorError(null);
      setAuthorizingByConnector((prev) => ({ ...prev, [connectorId]: true }));
      try {
        const res =
          connectorId === "ibkrMcp"
            ? await window.electronAPI!.ib.authorizeMcp()
            : await window.electronAPI!.brokerMcp!.authorize(brokerId);
        if (!mountedRef.current) return;
        if (!res?.ok) {
          setConnectorError(res?.error || `${connectorId} OAuth 授权失败，请重试。`);
        }
        await refreshConnectors();
      } catch (err) {
        if (mountedRef.current) {
          setConnectorError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (mountedRef.current) {
          setAuthorizingByConnector((prev) => ({ ...prev, [connectorId]: false }));
        }
      }
    },
    [refreshConnectors],
  );

  const handleAuthorizeIbkrConnector = useCallback(
    () => handleAuthorizeConnector("ibkrMcp"),
    [handleAuthorizeConnector],
  );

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

  const activeAuthorizingId =
    (["ibkrMcp", "longbridgeMcp", "robinhoodMcp"] as AgentConnectorId[]).find(
      (id) => authorizingByConnector[id],
    ) ?? null;

  return {
    hasElectron,
    agentStatus,
    effort,
    agyModelId,
    handleSelectEffort,
    handleSelectAgyModel,
    ibkrMcpEnabled: enabledConnectors.ibkrMcp,
    enabledConnectors,
    connectorsState,
    isConnectorMenuOpen,
    setIsConnectorMenuOpen,
    connectorSaving,
    connectorAuthorizing: Boolean(authorizingByConnector.ibkrMcp),
    connectorAuthorizingId: activeAuthorizingId,
    authorizingByConnector,
    connectorError,
    ibkrMcpTools: connectorTools.ibkrMcp ?? [],
    ibkrMcpToolsLoading: Boolean(connectorToolsLoading.ibkrMcp),
    connectorTools,
    connectorToolsLoading,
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
    refreshConnectorTools,
    handleToggleIbkrConnector,
    handleToggleConnector,
    handleAuthorizeIbkrConnector,
    handleAuthorizeConnector,
    handleCheckCliUpdate,
    handleSaveSystemPrompt,
    openSystemPrompt,
    handleSaveProjectPrompt,
    openProjectPrompt,
  };
}
