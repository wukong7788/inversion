import type { OptionsStrategyData } from "~/types/agent";

declare global {
  type IbProvider = "gateway" | "mcp";

  type IbSettings = {
    provider?: IbProvider;
    environment: "paper" | "live";
    host: string;
    port: number;
    clientId: number;
    accountAllowlist: string;
    timeoutSec: number;
    mcpEndpoint?: string;
  };

  type IbConnectionInfo = {
    env: "paper" | "live";
    host: string;
    port: number;
    clientId: number;
    accountId?: string;
    connected: boolean;
    timestamp: string;
  };

  type IbAccountSummary = {
    netLiquidation: string;
    totalCashValue: string;
    availableFunds: string;
    buyingPower: string;
    grossPositionValue: string;
    excessLiquidity: string;
    currency: string;
  };

  type IbPosition = {
    symbol: string;
    secType: string;
    currency: string;
    exchange: string;
    primaryExchange?: string;
    position: string;
    averageCost: string;
    marketPrice: string;
    marketValue: string;
    unrealizedPnl: string;
    realizedPnl: string;
    weight: string;
  };

  type IbMcpAuthStatus = {
    connected: boolean;
    expired: boolean;
    endpointMismatch?: boolean;
    endpoint: string;
    scope: string;
    authorizedAt: string | null;
    expiresAt: string | null;
    maskedAccountId: string | null;
    hasRefreshToken: boolean;
  };

  type IbMcpAuthActionResult = {
    ok: boolean;
    error?: string;
    auth?: IbMcpAuthStatus;
  };

  type IbSnapshotResult = {
    ok: boolean;
    provider?: IbProvider;
    authRequired?: boolean;
    toolsDiscovered?: string[];
    warnings?: string[];
    error?: string;
    connection?: IbConnectionInfo;
    account?: IbAccountSummary;
    positions?: IbPosition[];
  };

  type IbStatusResult = {
    ok: boolean;
    provider?: IbProvider;
    authRequired?: boolean;
    toolsDiscovered?: string[];
    error?: string;
    connection?: IbConnectionInfo;
  };

  type IbMcpToolCategory =
    | "market_data"
    | "historical"
    | "options_contracts"
    | "scanner"
    | "orders"
    | "account"
    | "other";

  type IbMcpToolInfo = {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
    category?: IbMcpToolCategory;
  };

  type IbMcpToolsListResult = {
    ok: boolean;
    provider?: IbProvider;
    authRequired?: boolean;
    error?: string;
    endpoint?: string;
    host?: string;
    port?: number;
    tools: IbMcpToolInfo[];
    blockedTools: string[];
    totalDiscovered?: number;
    accountId?: string;
    timestamp?: string;
  };

  type IbMcpToolCallResult = {
    ok: boolean;
    toolName: string;
    data: unknown;
    rawResult?: unknown;
    error?: string;
    timestamp: string;
  };

  type MoomooCliState = "not_installed" | "logged_in" | "logged_out" | "expired" | "error";

  type MoomooCliStatus = {
    installed: boolean;
    path: string | null;
    version: string | null;
    loggedIn: boolean;
    expired: boolean;
    status: MoomooCliState;
    quoteEnabled: boolean;
    tradeEnabled: boolean;
    quotePermissions: string[];
    clientName: string | null;
    expiresAt: number | null;
    apiReachable: boolean | null;
    apiLatencyMs: number | null;
    updateAvailable?: boolean;
    latestVersion?: string | null;
    error: string | null;
    checkedAt: string;
  };

  type IbAPI = {
    getSettings(): Promise<IbSettings>;
    saveSettings(payload: Partial<IbSettings>): Promise<IbSettings>;
    getStatus(): Promise<IbStatusResult>;
    getSnapshot(): Promise<IbSnapshotResult>;
    getMcpAuthStatus(): Promise<IbMcpAuthStatus>;
    authorizeMcp(): Promise<IbMcpAuthActionResult>;
    disconnectMcp(): Promise<IbMcpAuthActionResult>;
    listMcpTools(options?: {
      forceRefresh?: boolean;
      allowOrders?: boolean;
    }): Promise<IbMcpToolsListResult>;
    callMcpTool(toolName: string, args?: Record<string, unknown>): Promise<IbMcpToolCallResult>;
    getMoomooCliStatus(options?: { checkConnectivity?: boolean }): Promise<MoomooCliStatus>;
    updateMoomooCli?(): Promise<AgentCliUpdateResult>;
    loginMoomooCli?(): Promise<{ ok: boolean; message: string }>;
  };

  type SkillRiskLevel = "read" | "write" | "account_affecting";

  type SkillActionManifest = {
    id: string;
    title: string;
    description: string;
    inputSchema: Record<string, string>;
    outputSchema: Record<string, string>;
    requiresApproval: boolean;
    defaultMode?: "dry_run" | "paper" | "live";
  };

  type SkillManifest = {
    id: string;
    displayName: string;
    description: string;
    actions: SkillActionManifest[];
    riskLevel: SkillRiskLevel;
    icon?: string;
    examplePrompt?: string;
  };

  type AgentEvent = {
    conversationId?: string;
    cli?: AgentCli | null;
  } & (
    | {
        type: "message";
        role: "user" | "assistant";
        runId?: string;
        model?: string;
        modelLabel?: string;
        effort?: string;
        content: string;
        createdAt: string;
        thinking?: string | null;
      }
    | {
        type: "tool_call";
        callId: string;
        skillId: string;
        actionId: string;
        args: unknown;
        createdAt: string;
      }
    | {
        type: "tool_result";
        callId: string;
        status: "success" | "error" | "cancelled";
        result: unknown;
        elapsedMs: number;
        completedAt?: string;
      }
    | { type: "approval_required"; callId: string; reason: string; approvalSchema: unknown }
    | {
        type: "token";
        runId: string;
        model?: string;
        modelLabel?: string;
        effort?: string;
        delta: string;
        accumulated: string;
        createdAt?: string;
        stepIndex?: number;
      }
    | {
        type: "thinking";
        runId: string;
        model?: string;
        modelLabel?: string;
        effort?: string;
        delta: string;
        accumulated: string;
        createdAt?: string;
        stepIndex?: number;
      }
    | {
        type: "run_status";
        runId: string;
        status: "running" | "waiting_approval" | "done" | "error" | "cancelled";
        error?: string;
      }
  );

  type AgentReasoningEffort = "low" | "medium" | "high" | "xhigh";
  type AgentCli = "agy" | "codex";

  type CodexAgentModel = {
    id: string;
    label: string;
    efforts: { value: string; description: string }[];
    defaultEffort: string | null;
    isDefault: boolean;
  };

  type CodexAgentStatus = {
    available: boolean;
    version: string | null;
    models: CodexAgentModel[];
    error: string | null;
  };

  type BrokerMcpId = "ibkr" | "longbridge" | "robinhood";

  type AgentConnectorId = "ibkrMcp" | "longbridgeMcp" | "robinhoodMcp";

  type BrokerMcpEndpointPreset = {
    id: string;
    label: string;
    endpoint: string;
  };

  type AgentConnectorInfo = {
    id: AgentConnectorId;
    brokerId?: BrokerMcpId;
    name: string;
    enabled: boolean;
    endpoint: string;
    endpointPresets?: BrokerMcpEndpointPreset[];
    auth: IbMcpAuthStatus | null;
  };

  type AgentConnectorsState = {
    ibkrMcp: AgentConnectorInfo;
    longbridgeMcp?: AgentConnectorInfo;
    robinhoodMcp?: AgentConnectorInfo;
  };

  type BrokerMcpSettings = {
    mcpEndpoint: string;
    timeoutSec: number;
    accountAllowlist?: string;
  };

  type BrokerMcpStatusEntry = {
    id: BrokerMcpId;
    connectorId: AgentConnectorId;
    displayName: string;
    defaultEndpoint: string;
    endpointPresets: BrokerMcpEndpointPreset[];
    settings: BrokerMcpSettings;
    auth: IbMcpAuthStatus;
  };

  type BrokerMcpAPI = {
    list(): Promise<BrokerMcpStatusEntry[]>;
    getSettings(brokerId: BrokerMcpId): Promise<BrokerMcpSettings>;
    saveSettings(
      brokerId: BrokerMcpId,
      settings: Partial<BrokerMcpSettings>,
    ): Promise<BrokerMcpSettings>;
    getAuthStatus(brokerId: BrokerMcpId): Promise<IbMcpAuthStatus>;
    authorize(
      brokerId: BrokerMcpId,
    ): Promise<{ ok: boolean; auth?: IbMcpAuthStatus; error?: string }>;
    disconnect(brokerId: BrokerMcpId): Promise<{ ok: boolean; auth?: IbMcpAuthStatus }>;
    testConnection(brokerId: BrokerMcpId): Promise<IbStatusResult>;
    listTools(
      brokerId: BrokerMcpId,
      options?: { forceRefresh?: boolean; allowOrders?: boolean },
    ): Promise<IbMcpToolsResult>;
  };

  type AgyUpdateStatusInfo = {
    success: boolean;
    message: string;
    updatedAt: string | null;
  };

  type AgentCliUpdateResult = {
    ok: boolean;
    previousVersion: string | null;
    currentVersion: string | null;
    updated: boolean;
    upToDate: boolean;
    message: string;
  };

  type AgentRuntimeStatus = {
    provider: string;
    model: string;
    modelId?: string;
    defaultEffort?: AgentReasoningEffort;
    supportedEfforts?: AgentReasoningEffort[];
    connectors?: AgentConnectorsState;
    apiKeySet: boolean;
    logDir: string;
    skillsCount: number;
    runtime: string;
    agyAvailable?: boolean;
    agyPath?: string | null;
    agySource?: "local" | null;
    agyVersion?: string | null;
    agyUpdateStatus?: AgyUpdateStatusInfo | null;
    sessionsCount?: number;
  };

  type ConversationSummary = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    agyConversationId: string | null;
    projectId?: string | null;
    replySource?: AgentCli | "mixed" | null;
    messageCount: number;
    toolCallCount?: number;
    lastMessage: string;
    pinned?: boolean;
    pinnedAt?: string | null;
    archived?: boolean;
    archivedAt?: string | null;
  };

  type ConversationUpdatePayload = {
    title?: string;
    pinned?: boolean;
    archived?: boolean;
    projectId?: string | null;
  };

  type ToolProviderKind = "ibkr_mcp" | "longbridge_mcp" | "robinhood_mcp" | "moomoo_cli" | "other";

  type ConversationToolCallInspection = {
    callId: string | null;
    runId: string | null;
    skillId: string;
    actionId: string;
    provider?: ToolProviderKind;
    displaySkillId?: string;
    displayActionId?: string;
    args: unknown;
    status: string;
    elapsedMs: number | null;
    resultPreview: string;
    createdAt: string | null;
    completedAt: string | null;
  };

  type ConversationToolSummaryItem = {
    skillId: string;
    actionId: string;
    provider?: ToolProviderKind;
    count: number;
    errorCount: number;
    totalElapsedMs: number;
  };

  type ConversationProviderSummaryItem = {
    provider: ToolProviderKind;
    count: number;
    errorCount: number;
    totalElapsedMs: number;
    avgElapsedMs: number | null;
  };

  type ConversationAuditRunItem = {
    conversationId?: string;
    agyConversationId?: string | null;
    runId?: string;
    status?: string;
    error?: string;
    model?: string;
    effort?: string;
    skillsUsed?: string[];
    toolCallCount?: number;
    durationSeconds?: number;
    usage?: unknown;
    timestamp?: string;
  };

  type ConversationInspection = {
    conversationId: string;
    agyConversationId: string | null;
    title: string;
    createdAt: string | null;
    updatedAt: string | null;
    pinned: boolean;
    archived: boolean;
    messageCount: number;
    skillsUsed: string[];
    toolCalls: ConversationToolCallInspection[];
    toolSummary: ConversationToolSummaryItem[];
    providerSummary?: ConversationProviderSummaryItem[];
    auditRuns: ConversationAuditRunItem[];
  };

  type ReverificationResult = {
    success: boolean;
    verifiedAt?: string;
    raw?: unknown;
    strategyData?: OptionsStrategyData | null;
    elapsedMs?: number;
    error?: string;
  };

  type AgentProjectPrompt = {
    prompt: string;
    defaultPrompt: string;
    updatedAt: string | null;
    isDefault: boolean;
    maxLength?: number;
    starredSymbols?: string[];
  };

  type AgentProject = {
    id: string;
    name: string;
    icon: string;
    prompt: string;
    createdAt: string;
    updatedAt: string;
  };

  type AgentProjectPayload = {
    name?: string;
    icon?: string;
    prompt?: string;
  };

  type AgentActiveRunSnapshot = {
    runId: string;
    cli: AgentCli;
    model?: string;
    modelLabel?: string;
    effort?: string;
    status: "running";
    streamingText?: string;
    streamingThinking?: string;
    createdAt?: string;
  };

  type AgentAPI = {
    listSkills(): Promise<SkillManifest[]>;
    getSystemPrompt(): Promise<AgentProjectPrompt>;
    saveSystemPrompt(prompt: string): Promise<AgentProjectPrompt>;
    listProjects(): Promise<AgentProject[]>;
    createProject(payload: { name: string; icon?: string; prompt?: string }): Promise<AgentProject>;
    updateProject(projectId: string, updates: AgentProjectPayload): Promise<AgentProject>;
    deleteProject(projectId: string): Promise<boolean>;
    getProjectPrompt(projectId?: string): Promise<AgentProjectPrompt>;
    saveProjectPrompt(prompt: string, projectId?: string): Promise<AgentProjectPrompt>;
    getStatus(): Promise<AgentRuntimeStatus>;
    getCodexStatus(refresh?: boolean): Promise<unknown>;
    checkAgyUpdate(): Promise<unknown>;
    checkCodexUpdate(): Promise<unknown>;
    getConnectors(): Promise<AgentConnectorsState>;
    setConnector(payload: {
      id: AgentConnectorId;
      enabled: boolean;
    }): Promise<AgentConnectorsState>;
    listConversations(): Promise<ConversationSummary[]>;
    createConversation(options?: {
      title?: string;
      projectId?: string | null;
    }): Promise<{ conversationId: string; projectId?: string | null }>;
    getConversation(conversationId: string): Promise<{
      conversationId: string;
      title?: string;
      events: AgentEvent[];
      createdAt: string;
      updatedAt?: string;
      agyConversationId?: string | null;
      projectId?: string | null;
      pinned?: boolean;
      pinnedAt?: string | null;
      archived?: boolean;
      archivedAt?: string | null;
      activeRun?: AgentActiveRunSnapshot | null;
    } | null>;
    inspectConversation(conversationId: string): Promise<ConversationInspection | null>;
    deleteConversation(conversationId: string): Promise<boolean>;
    updateConversation(
      conversationId: string,
      update: string | ConversationUpdatePayload,
    ): Promise<boolean>;
    sendMessage(
      conversationId: string,
      message: string,
      options?: {
        cli?: AgentCli;
        effort?: string;
        model?: string;
        connectors?: { ibkrMcp?: boolean; longbridgeMcp?: boolean; robinhoodMcp?: boolean };
        stageOrder?: boolean;
      },
    ): Promise<{ runId: string } | { cancelled: true; runId?: string }>;
    stopRun(runId: string): Promise<boolean>;
    reverifyOptions(payload: { symbol: string; offline?: boolean }): Promise<ReverificationResult>;
    onAgentEvent(callback: (event: AgentEvent) => void): () => void;
  };

  type IntegrationAiProfilePublic = {
    label: string;
    baseUrl: string;
    model: string;
    apiKeySet: boolean;
    apiKeyPreview: string;
    apiKeyRequired: boolean;
  };

  type IntegrationSettingsPublic = {
    version: number;
    omdo: {
      baseUrl: string;
      apiKeySet: boolean;
      apiKeyPreview: string;
    };
    ai: {
      provider: string;
      profiles: Record<string, IntegrationAiProfilePublic>;
    };
    updatedAt: string | null;
  };

  type IntegrationSettingsSavePayload = {
    omdo?: {
      baseUrl?: string;
      apiKey?: string;
      clearApiKey?: boolean;
    };
    ai?: {
      provider?: string;
      baseUrl?: string;
      model?: string;
      apiKey?: string;
      clearApiKey?: boolean;
    };
  };

  interface ElectronAPI {
    getIntegrationSettings(): Promise<unknown>;
    saveIntegrationSettings(payload: IntegrationSettingsSavePayload): Promise<unknown>;
    ib: IbAPI;
    brokerMcp?: BrokerMcpAPI;
    agent: AgentAPI;
    dataDir: {
      getInfo(): Promise<{
        currentDataDir: string;
        defaultDataDir: string;
        isCustom: boolean;
        writable: boolean;
        exists: boolean;
        stats: {
          exists: boolean;
          isEmpty: boolean;
          earnings: boolean;
          research: boolean;
          logs: boolean;
          starred: boolean;
        };
      }>;
      selectFolder(): Promise<{
        canceled: boolean;
        path?: string;
        validation?: {
          valid: boolean;
          exists: boolean;
          writable: boolean;
          error?: string;
          path?: string;
        };
        stats?: {
          exists: boolean;
          isEmpty: boolean;
          earnings: boolean;
          research: boolean;
          logs: boolean;
          starred: boolean;
        };
      }>;
      validate(dirPath: string): Promise<{
        validation: {
          valid: boolean;
          exists: boolean;
          writable: boolean;
          error?: string;
          path?: string;
        };
        stats: {
          exists: boolean;
          isEmpty: boolean;
          earnings: boolean;
          research: boolean;
          logs: boolean;
          starred: boolean;
        };
      }>;
      save(payload: { customDataDir: string; initializeStructure?: boolean }): Promise<{
        success: boolean;
        currentDataDir: string;
        isCustom: boolean;
        restartRequired: boolean;
      }>;
      reset(): Promise<{
        success: boolean;
        currentDataDir: string;
        isCustom: boolean;
        restartRequired: boolean;
      }>;
    };
    screener?: {
      refresh(options?: { symbols?: string[] }): Promise<{
        ok: boolean;
        inFlight?: boolean;
        latestPriceDate?: string | null;
        generatedAt?: string | null;
        symbolCount?: number;
        pricedCount?: number;
        requestedSymbolCount?: number;
        requestedPricedCount?: number;
        requestedLatestPriceDate?: string | null;
        barsPersistedCount?: number;
        requestedPriceStatuses?: Record<string, string>;
        outputPath?: string | null;
        priceError?: string | null;
        omdoError?: string | null;
        error?: string;
      }>;
    };
    scheduler?: {
      getSettings(): Promise<SchedulerSettings>;
      saveSettings(payload: Partial<SchedulerSettings>): Promise<SchedulerSettings>;
      getStatus(): Promise<SchedulerStatus>;
      getLogs(options?: { runId?: string | null; limit?: number }): Promise<SchedulerLogsResponse>;
      runNow(options?: {
        dryRun?: boolean;
        symbols?: string[];
        pipelines?: SchedulerPipelineName[];
        scope?: SchedulerScopeConfig;
        smartSkip?: boolean;
        maxConcurrency?: number;
      }): Promise<{
        ok: boolean;
        inFlight?: boolean;
        record?: SchedulerRunRecord;
        error?: string;
      }>;
      stopRun(): Promise<boolean>;
      onSchedulerEvent(callback: (event: SchedulerEventPayload) => void): () => void;
    };
    relaunchApp(): Promise<boolean>;
    reloadPage(): Promise<boolean>;
  }

  type SchedulerScheduleType = "weekdays" | "daily" | "weekly";
  type SchedulerScopeType = "starred" | "all" | "group" | "symbol";
  type SchedulerScopeConfig = {
    type: SchedulerScopeType;
    groupName: string;
    symbol: string;
    label?: string;
  };
  type SchedulerPipelineName =
    | "earnings_watch"
    | "analyst_benchmark"
    | "narrative_pulse"
    | "thesis_deduction";

  type SchedulerPipelineScheduleConfig = {
    enabled: boolean;
    scheduleType: SchedulerScheduleType;
    timeLocal: string;
    weeklyDay: number;
    cli: AgentCli;
    model: string;
    effort: string;
    newsEngine?: string;
  };

  type SchedulerThesisPipelineConfig = {
    enabled: boolean;
    triggerMode: "cascade_draft" | "manual_only";
    outputMode: "draft";
    cli: AgentCli;
    model: string;
    effort: string;
    redTeamModel: string;
    redTeamEffort: string;
  };

  type SchedulerPipelinesConfig = {
    earnings_watch: SchedulerPipelineScheduleConfig;
    analyst_benchmark: SchedulerPipelineScheduleConfig;
    narrative_pulse: SchedulerPipelineScheduleConfig;
    thesis_deduction: SchedulerThesisPipelineConfig;
  };

  type SchedulerSettings = {
    enabled: boolean;
    scheduleType: SchedulerScheduleType;
    timeLocal: string;
    weeklyDay: number;
    cli: AgentCli;
    model: string;
    effort: string;
    maxSymbolsPerRun: number;
    maxConcurrency: number;
    autoRefreshScreener: boolean;
    scope?: SchedulerScopeConfig;
    pipelines?: SchedulerPipelinesConfig;
  };

  type SchedulerLogLevel = "info" | "skip" | "tool" | "success" | "warn" | "error";

  type SchedulerLogEntry = {
    id: string;
    runId: string;
    timestamp: string;
    level: SchedulerLogLevel;
    pipeline: SchedulerPipelineName | null;
    symbol: string | null;
    message: string;
    detail: string | null;
  };

  type SchedulerLogsResponse = {
    ok: boolean;
    runId: string | null;
    entries: SchedulerLogEntry[];
    error: string | null;
  };

  type SchedulerStepStatus =
    | "pending"
    | "queued"
    | "running"
    | "completed"
    | "skipped"
    | "deferred"
    | "failed"
    | "cancelled";

  type SchedulerSymbolPipelineStates = Record<
    string,
    Partial<Record<SchedulerPipelineName, SchedulerStepStatus>>
  >;

  type SchedulerActiveRun = {
    runId: string;
    trigger: string;
    dryRun: boolean;
    smartSkip?: boolean;
    scope?: SchedulerScopeConfig;
    pipelines?: SchedulerPipelineName[];
    symbolPipelineStates?: SchedulerSymbolPipelineStates;
    startedAt: string;
    phase: string;
    currentSymbol: string | null;
    processedCount: number;
    totalDue: number;
  };

  type SchedulerRunRecord = {
    runId: string;
    trigger: string;
    dryRun: boolean;
    smartSkip?: boolean;
    scope?: SchedulerScopeConfig | null;
    pipelines?: SchedulerPipelineName[];
    symbolPipelineStates?: SchedulerSymbolPipelineStates;
    startedAt: string;
    finishedAt: string | null;
    status: string;
    totalStarred: number;
    dueSymbols: string[];
    upToDateSymbols?: string[];
    completedSymbols: string[];
    cascadedDraftSymbols?: string[];
    failedSymbols: Array<{ symbol: string; pipeline?: string; error: string }>;
    skippedSymbols: string[];
    detectorErrors: Array<{
      symbol: string;
      pipeline?: string;
      status: string;
      error: string | null;
    }>;
    screenerRefreshed: boolean;
    error: string | null;
  };

  type SchedulerStatus = {
    settings: SchedulerSettings;
    running: boolean;
    activeRun: SchedulerActiveRun | null;
    recentRuns: SchedulerRunRecord[];
  };

  type SchedulerEventPayload = {
    type: string;
    timestamp: string;
    state?: SchedulerActiveRun;
    symbol?: string;
    pipeline?: SchedulerPipelineName;
    record?: SchedulerRunRecord;
    entry?: SchedulerLogEntry;
    detection?: unknown;
  };

  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export {};
