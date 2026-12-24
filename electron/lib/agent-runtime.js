const path = require("path");
const { AgentProjectStore } = require("./agent-project-store");
const { AgentSessionStore } = require("./agent-session-store");
const { CodexRunner } = require("./codex-runner");
const {
  AgyRunner,
  DEFAULT_AGY_MODEL,
  DEFAULT_AGY_EFFORT,
  VALID_EFFORTS,
  normalizeEffort,
  resolveAgyModel,
} = require("./agy-runner");
const {
  DEFAULT_PROJECT_PROMPT,
  DEFAULT_SYSTEM_PROMPT,
  MAX_PROJECT_PROMPT_LENGTH,
  SKILL_MANIFESTS,
  expandProjectPromptTemplate,
  formatAgyModelLabel,
  generateSmartTitle,
  listDisabledAppSkills,
  readConnectorSettings,
  readProjectPromptSettings,
  readStarredSymbols,
  readSystemPromptSettings,
  scanSkills,
  writeConnectorSettings,
  writeProjectPromptSettings,
  writeSystemPromptSettings,
} = require("./agent-config");
const {
  buildBrokerMcpPromptContext,
  buildConnectorsPayload,
  buildIbkrMcpPromptContext,
  createIbkrMcpBridgeWorkspace,
} = require("./agent-mcp-context");
const { getBrokerMcpByConnectorId, listBrokerMcpConfigs } = require("./broker-mcp-registry");
const {
  classifyToolCall,
  createAgentAuditService,
  extractSkillsFromToolEvent,
  extractSlashSkills,
} = require("./agent-audit");
const { runOptionsReverification } = require("./agent-options-reverify");

function withRecentTranscript(message, events) {
  const history = [];
  let remaining = 24_000;
  for (let index = events.length - 1; index >= 0 && history.length < 12 && remaining > 0; index--) {
    const entry = events[index];
    if (entry.type !== "message" || (entry.role !== "user" && entry.role !== "assistant")) continue;
    if (typeof entry.content !== "string") continue;
    const content = entry.content.slice(-remaining);
    history.unshift({ role: entry.role, ...(entry.cli ? { cli: entry.cli } : {}), content });
    remaining -= content.length;
  }
  if (!history.length) return message;
  return `[Recent conversation transcript]\n${JSON.stringify(history)}\n[/Recent conversation transcript]\n\n[Current request]\n${message}`;
}

function getPromptWithTranscript(message, conversation, cli) {
  const { events, agyConversationId } = conversation;
  if (cli === "codex" || !agyConversationId) return withRecentTranscript(message, events);

  const lastAgyReply = events.findLastIndex(
    (event) => event.type === "message" && event.role === "assistant" && event.cli === "agy",
  );
  const newerEvents = events.slice(lastAgyReply + 1);
  return newerEvents.some((event) => event.type === "message" && event.cli === "codex")
    ? withRecentTranscript(message, newerEvents)
    : message;
}

/**
 * Creates the Electron main-process Agent Runtime, registering `agent:*` IPC handlers
 * and managing local CLI runs, session persistence, audit logs, and IBKR MCP bridging.
 */
function createAgentRuntime({
  app,
  ipcMain,
  settingsStore,
  ibManager = null,
  brokerMcpManager = null,
  runtime = null,
  appendLog,
  getWindow,
  assertTrustedSender,
  projectRoot = path.resolve(__dirname, "../.."),
  dataDir = null,
  getDataDir = null,
  agyRunner: customAgyRunner = null,
  codexRunner = new CodexRunner({ projectRoot }),
}) {
  const getActiveDataDir = () => (typeof getDataDir === "function" ? getDataDir() : dataDir);
  const agentRootDir = path.join(app.getPath("userData"), "agent");
  const sessionsDir = path.join(agentRootDir, "sessions");
  const connectorsPath = path.join(agentRootDir, "connectors.json");
  const projectPromptPath = path.join(agentRootDir, "project-prompt.json");
  const systemPromptPath = path.join(agentRootDir, "system-prompt.json");
  const projectsPath = path.join(agentRootDir, "projects.json");
  const mcpBridgeRootDir = path.join(agentRootDir, "mcp-bridge");

  const sessionStore = new AgentSessionStore({
    sessionsDir,
    log: appendLog,
  });

  const projectStore = new AgentProjectStore({
    projectsPath,
    log: appendLog,
  });
  projectStore.initializeAndMigrate({
    sessionStore,
    legacyProjectPromptPath: projectPromptPath,
  });

  const {
    clearBrokerMcpBridgeWorkspace,
    clearIbkrMcpBridgeWorkspace,
    prepareBrokerMcpTurns,
  } = createIbkrMcpBridgeWorkspace({
    mcpBridgeRootDir,
    ibManager,
    brokerMcpManager,
    settingsStore,
    appendLog,
  });

  const { appendAuditLog, inspectConversationRecord } = createAgentAuditService({
    getLogsDir: () => path.join(app.getPath("userData"), "agent", "logs"),
    appendLog,
  });

  const agyRunner =
    customAgyRunner ||
    new AgyRunner({
      projectRoot,
      log: appendLog,
    });

  let nextRunId = 0;
  const activeConversations = new Set();
  const activeConversationObjects = new Map();
  const activeRunStates = new Map();
  const activeBridgeReleases = new Map();
  const pendingDispatchRuns = new Map();
  const pendingCancelledRunIds = new Set();

  function saveConversationWithValidProject(conv) {
    if (conv && conv.projectId && !projectStore.getProject(conv.projectId)) {
      conv.projectId = null;
    }
    return sessionStore.saveConversation(conv);
  }

  function send(event) {
    const window = getWindow();
    if (window && !window.isDestroyed()) {
      window.webContents.send("agent-event", event);
    }
  }

  function getConnectorsPayload() {
    return buildConnectorsPayload({
      connectorsPath,
      settingsStore,
      ibManager,
      brokerMcpManager,
      appendLog,
    });
  }

  function buildPromptPayload(promptState) {
    return {
      ...promptState,
      maxLength: MAX_PROJECT_PROMPT_LENGTH,
      starredSymbols: readStarredSymbols(getActiveDataDir(), projectRoot, appendLog),
    };
  }

  async function buildEffectivePromptAndAddDirs(
    message,
    payloadConnectors,
    cli,
    projectId = null,
    stageOrder = true,
  ) {
    const storedConnectors = readConnectorSettings(connectorsPath, appendLog);
    const enabledMap = {};
    for (const config of listBrokerMcpConfigs()) {
      const key = config.connectorId;
      enabledMap[key] =
        typeof payloadConnectors?.[key] === "boolean"
          ? payloadConnectors[key]
          : Boolean(storedConnectors[key]);
    }
    const enabledConfigs = listBrokerMcpConfigs().filter((config) => enabledMap[config.connectorId]);

    const promptBlocks = [];
    let bridge;
    const activeDataDir = getActiveDataDir();
    const disabledAppSkills = listDisabledAppSkills(projectRoot, activeDataDir);
    if (disabledAppSkills.length > 0) {
      promptBlocks.push(
        `[App Skill Boundary: Ignore disabled app skills (${disabledAppSkills.join(", ")}) and repository-dev skills (code-review, react-router).]`,
      );
    } else {
      promptBlocks.push(
        "[App Skill Boundary: Ignore repository-dev skills (code-review, react-router).]",
      );
    }
    const starredSymbols = readStarredSymbols(activeDataDir, projectRoot, appendLog);
    const systemPromptState = readSystemPromptSettings(systemPromptPath, appendLog);
    const expandedSystemPrompt = expandProjectPromptTemplate(systemPromptState.prompt, {
      starredSymbols,
    });
    if (expandedSystemPrompt) {
      promptBlocks.push(`[System Prompt]\n${expandedSystemPrompt}\n[/System Prompt]`);
    }
    const activeProject = projectId ? projectStore.getProject(projectId) : null;
    if (activeProject) {
      const expandedProjectPrompt = expandProjectPromptTemplate(activeProject.prompt, {
        starredSymbols,
      });
      if (expandedProjectPrompt) {
        promptBlocks.push(
          `[Project Prompt: ${activeProject.name}]\n${expandedProjectPrompt}\n[/Project Prompt]`,
        );
      }
    }
    promptBlocks.push(
      '[UI Option Card Format: When recommending concrete option strategies (e.g. Spread, LEAP, Protective Put, Collar, PMCC, Risk Reversal, CSP, Iron Condor), include a fenced ```option-card JSON block for each strategy so the UI renders a structured visual card instead of burying parameters in dense bullets. 等级 `"grade"` 支持 `"S"|"A"|"B"|"C"`（`S` 仅用于最稳首选）。中文表达禁用“借方/贷方”，买方价差写「买 Call/Put 价差（看涨/看跌）」配「参考净支出」，卖方收租写「卖 Put/Call 收租价差（守支撑/压阻力）」或「双向收租（铁鹰区间）」配「参考净收租」。Schema: {"badge":"S级最稳首选：QQQ 卖 Call 收租价差（压阻力）","grade":"S","symbol":"QQQ","expiry":"2026-12-04","dte":"9 DTE","legs":"Sell 670 Call / Buy 675 Call","spotPrice":"$638.10","pricingLabel":"参考净收租","pricingValue":"$0.82","breakeven":"$670.82","maxLoss":"$418.00","maxProfit":"$82.00","quantity":1,"tags":["IVP 98.4%","PoP 83.7%"],"note":"基于实际行情/盘口状态说明或执行底线；未开盘/无实时盘口时只写原则阈值，严禁编造报价。"}]',
    );
    if (cli === "codex") {
      promptBlocks.push(
        "[Moomoo CLI: Use the inversion_moomoo_quote tool for live market data, account/position queries, and order/sim trading on explicit user intent (live orders require preview + --execute confirmation); preserve source timestamps. Pass a command name such as snapshot, option chain, position, or order buy, positional args/symbols, and flags as --flag=value. The tool returns JSON.]",
      );
    }
    if (enabledConfigs.length > 0) {
      bridge = await prepareBrokerMcpTurns({ enabledMap, cli, stageOrder });
      try {
        const contextBlocks = await Promise.all(
          enabledConfigs.map((config) =>
            buildBrokerMcpPromptContext({
              brokerId: config.id,
              brokerMcpManager,
              ibManager,
              settingsStore,
              appendLog,
              bridgeAttached: Boolean(bridge?.bridgesById?.[config.id]),
              stageOrder: Boolean(bridge?.bridgesById?.[config.id]) && stageOrder,
              cli,
            }),
          ),
        );
        for (const block of contextBlocks) {
          if (block) promptBlocks.push(block);
        }
        if (bridge && !bridge.isActive()) {
          throw new Error("券商 MCP 连接已关闭，请重新发送。");
        }
      } catch (error) {
        bridge?.release();
        throw error;
      }
    }

    const effectivePrompt =
      promptBlocks.length > 0 ? `${promptBlocks.join("\n\n")}\n\n${message}` : message;
    return {
      effectivePrompt,
      addDirs: bridge?.workspace ? [bridge.workspace] : [],
      ibkrMcpUrl: bridge?.ibkrMcpUrl,
      mcpServers: bridge?.mcpServers,
      releaseBridge: bridge?.release,
    };
  }

  function startPromptRun({
    conversation,
    cli,
    runId,
    message,
    effectivePrompt,
    effort,
    model,
    modelLabel,
    addDirs,
    ibkrMcpUrl,
    mcpServers,
    releaseBridge,
    sendConversationEvent,
  }) {
    const runToolCalls = [];
    const runToolByCallId = new Map();
    const runToolStartMs = new Map();
    const runSkills = new Set(extractSlashSkills(message));
    const runner = cli === "codex" ? codexRunner : agyRunner;
    const createdAt = new Date().toISOString();
    const replyMeta = {
      ...(model ? { model } : {}),
      ...(modelLabel ? { modelLabel } : {}),
      ...(effort ? { effort } : {}),
    };
    let settled = false;
    if (releaseBridge) activeBridgeReleases.set(runId, releaseBridge);

    function finish() {
      if (settled) return false;
      settled = true;
      activeBridgeReleases.delete(runId);
      releaseBridge?.();
      activeConversations.delete(conversation.id);
      activeConversationObjects.delete(conversation.id);
      activeRunStates.delete(conversation.id);
      return true;
    }

    function finalizePendingTools(fallbackStatus, fallbackMessage) {
      const completedAt = new Date().toISOString();
      const nowMs = Date.now();
      for (const record of runToolCalls) {
        if (record.status !== "running") continue;
        const startedAtMs = record.callId ? runToolStartMs.get(record.callId) : undefined;
        const elapsedMs =
          typeof startedAtMs === "number" && Number.isFinite(startedAtMs)
            ? Math.max(0, nowMs - startedAtMs)
            : 0;
        record.status = fallbackStatus;
        record.elapsedMs = elapsedMs;
        const syntheticResult = {
          type: "tool_result",
          runId,
          callId: record.callId,
          status: fallbackStatus,
          result: fallbackMessage,
          elapsedMs,
          completedAt,
        };
        conversation.events.push(syntheticResult);
        sendConversationEvent(syntheticResult);
      }
    }

    const callbacks = {
      prompt: effectivePrompt,
      runId,
      agyConversationId: cli === "agy" ? conversation.agyConversationId : null,
      effort,
      model,
      addDirs,
      ibkrMcpUrl,
      mcpServers,
      dataDir: cli === "codex" ? getActiveDataDir() : undefined,
      onInit: ({ conversationId }) => {
        if (cli === "agy" && conversationId && conversation.agyConversationId !== conversationId) {
          conversation.agyConversationId = conversationId;
          saveConversationWithValidProject(conversation);
        }
      },
      onToken: ({ delta, accumulated, stepIndex }) => {
        const activeState = activeRunStates.get(conversation.id);
        if (activeState && activeState.runId === runId) {
          activeState.streamingText = accumulated || "";
        }
        sendConversationEvent({
          type: "token",
          runId,
          cli,
          ...replyMeta,
          delta,
          accumulated,
          stepIndex,
          createdAt,
        });
      },
      onThinking: ({ delta, accumulated, stepIndex }) => {
        const activeState = activeRunStates.get(conversation.id);
        if (activeState && activeState.runId === runId) {
          activeState.streamingThinking = accumulated || "";
        }
        sendConversationEvent({
          type: "thinking",
          runId,
          cli,
          ...replyMeta,
          delta,
          accumulated,
          stepIndex,
          createdAt,
        });
      },
      onToolCall: ({ callId, toolName, args }) => {
        const isMcpToolCall =
          toolName === "call_mcp_tool" && args && typeof args === "object" && args.ToolName;
        const normalizedArgs = isMcpToolCall ? (args.Arguments ?? args) : args;
        const existingRecord = callId ? runToolByCallId.get(callId) : null;
        if (existingRecord) {
          existingRecord.args = normalizedArgs;
          const existingEvent = [...conversation.events]
            .reverse()
            .find((ev) => ev.type === "tool_call" && ev.callId === callId);
          if (existingEvent) {
            existingEvent.args = normalizedArgs;
          }
          return;
        }
        const toolCallEvent = {
          type: "tool_call",
          runId,
          callId,
          skillId: isMcpToolCall ? String(args.ServerName || "ibkr") : toolName,
          actionId: isMcpToolCall ? String(args.ToolName) : toolName,
          args: normalizedArgs,
          createdAt: new Date().toISOString(),
        };
        for (const skill of extractSkillsFromToolEvent(toolCallEvent)) {
          runSkills.add(skill);
        }
        const classified = classifyToolCall(toolCallEvent);
        const runRecord = {
          callId: toolCallEvent.callId,
          skillId: toolCallEvent.skillId,
          actionId: toolCallEvent.actionId,
          provider: classified.provider,
          displaySkillId: classified.displaySkillId,
          displayActionId: classified.displayActionId,
          args: toolCallEvent.args,
          status: "running",
          elapsedMs: null,
        };
        runToolCalls.push(runRecord);
        if (toolCallEvent.callId) {
          runToolByCallId.set(toolCallEvent.callId, runRecord);
          runToolStartMs.set(toolCallEvent.callId, Date.now());
        }
        conversation.events.push(toolCallEvent);
        sendConversationEvent(toolCallEvent);
      },
      onToolResult: ({ callId, output, durationSeconds, status }) => {
        const numericDuration = Number(durationSeconds);
        const startedAtMs = callId ? runToolStartMs.get(callId) : undefined;
        const elapsedMs = Number.isFinite(numericDuration)
          ? Math.max(0, Math.round(numericDuration * 1000))
          : typeof startedAtMs === "number" && Number.isFinite(startedAtMs)
            ? Math.max(0, Date.now() - startedAtMs)
            : 0;
        const toolResultEvent = {
          type: "tool_result",
          runId,
          callId,
          status,
          result: output,
          elapsedMs,
          completedAt: new Date().toISOString(),
        };
        const record = callId ? runToolByCallId.get(callId) : null;
        if (record) {
          record.status = status || "success";
          record.elapsedMs = elapsedMs;
        }
        conversation.events.push(toolResultEvent);
        sendConversationEvent(toolResultEvent);
      },
      onComplete: ({ text, thinking, usage, durationSeconds, agyConversationId }) => {
        if (!finish()) return;
        finalizePendingTools("success", "(未返回明细，回合已完成)");
        if (cli === "agy" && agyConversationId) {
          conversation.agyConversationId = agyConversationId;
        }
        const assistantEvent = {
          type: "message",
          role: "assistant",
          runId,
          cli,
          ...replyMeta,
          content: text,
          thinking: thinking || null,
          createdAt: new Date().toISOString(),
          usage,
        };
        conversation.events.push(assistantEvent);
        const statusEvent = { type: "run_status", runId, cli, status: "done" };
        conversation.events.push(statusEvent);
        saveConversationWithValidProject(conversation);
        sendConversationEvent(assistantEvent);
        sendConversationEvent(statusEvent);

        appendAuditLog({
          conversationId: conversation.id,
          agyConversationId: conversation.agyConversationId,
          runId,
          status: "done",
          cli,
          model,
          effort,
          skillsUsed: Array.from(runSkills),
          toolCallCount: runToolCalls.length,
          toolCalls: runToolCalls,
          userMessage: message,
          assistantResponse: text,
          durationSeconds,
          usage,
          timestamp: new Date().toISOString(),
        });
      },
      onError: (err) => {
        if (!finish()) return;
        const runOutcome = err.cancelled ? "cancelled" : "error";
        finalizePendingTools(
          "error",
          err.cancelled ? "任务已取消，工具未返回结果" : `运行异常中断: ${err.message}`,
        );
        const statusEvent = {
          type: "run_status",
          runId,
          cli,
          status: runOutcome,
          error: err.message,
        };
        conversation.events.push(statusEvent);
        saveConversationWithValidProject(conversation);
        sendConversationEvent(statusEvent);
        appendAuditLog({
          conversationId: conversation.id,
          agyConversationId: conversation.agyConversationId,
          runId,
          status: runOutcome,
          cli,
          error: err.message,
          model,
          effort,
          skillsUsed: Array.from(runSkills),
          toolCallCount: runToolCalls.length,
          toolCalls: runToolCalls,
          userMessage: message,
          timestamp: new Date().toISOString(),
        });
        appendLog(`[agent] ${cli} execution error: ${err.message}`);
      },
    };
    try {
      runner.runPrompt(callbacks).catch(callbacks.onError);
    } catch (error) {
      callbacks.onError(error);
    }
  }

  ipcMain.handle("agent:listSkills", (event) => {
    assertTrustedSender(event);
    return scanSkills(projectRoot, getActiveDataDir());
  });

  ipcMain.handle("agent:getSystemPrompt", (event) => {
    assertTrustedSender(event);
    return buildPromptPayload(readSystemPromptSettings(systemPromptPath, appendLog));
  });

  ipcMain.handle("agent:saveSystemPrompt", (event, payload = {}) => {
    assertTrustedSender(event);
    return buildPromptPayload(writeSystemPromptSettings(systemPromptPath, payload?.prompt));
  });

  ipcMain.handle("agent:listProjects", (event) => {
    assertTrustedSender(event);
    return projectStore.listProjects();
  });

  ipcMain.handle("agent:createProject", (event, payload = {}) => {
    assertTrustedSender(event);
    return projectStore.createProject({
      name: payload?.name,
      icon: payload?.icon,
      prompt: payload?.prompt,
    });
  });

  ipcMain.handle("agent:updateProject", (event, payload = {}) => {
    assertTrustedSender(event);
    const updates = {};
    if (Object.hasOwn(payload, "name")) updates.name = payload.name;
    if (Object.hasOwn(payload, "icon")) updates.icon = payload.icon;
    if (Object.hasOwn(payload, "prompt")) updates.prompt = payload.prompt;
    const updated = projectStore.updateProject(payload?.projectId, updates);
    if (!updated) throw new Error("Project not found");
    return updated;
  });

  ipcMain.handle("agent:deleteProject", (event, payload = {}) => {
    assertTrustedSender(event);
    const projectId = typeof payload === "string" ? payload : payload?.projectId;
    const deleted = projectStore.deleteProject(projectId);
    if (deleted) {
      sessionStore.clearProjectId(projectId);
      for (const activeConv of activeConversationObjects.values()) {
        if (activeConv.projectId === projectId) {
          activeConv.projectId = null;
        }
      }
    }
    return deleted;
  });

  ipcMain.handle("agent:getProjectPrompt", (event, payload = {}) => {
    assertTrustedSender(event);
    const requestedId = typeof payload === "string" ? payload : payload?.projectId;
    const projects = projectStore.listProjects();
    const targetProject = requestedId
      ? projectStore.getProject(requestedId)
      : projects[0] || null;
    if (targetProject) {
      return buildPromptPayload({
        prompt: targetProject.prompt,
        defaultPrompt: DEFAULT_PROJECT_PROMPT,
        updatedAt: targetProject.updatedAt,
        isDefault: targetProject.prompt === DEFAULT_PROJECT_PROMPT,
      });
    }
    return buildPromptPayload(readProjectPromptSettings(projectPromptPath, appendLog));
  });

  ipcMain.handle("agent:saveProjectPrompt", (event, payload = {}) => {
    assertTrustedSender(event);
    const requestedId = typeof payload?.projectId === "string" ? payload.projectId : null;
    const projects = projectStore.listProjects();
    const targetId = requestedId || projects[0]?.id || null;
    if (targetId && projectStore.getProject(targetId)) {
      const updated = projectStore.updateProject(targetId, { prompt: payload?.prompt });
      return buildPromptPayload({
        prompt: updated.prompt,
        defaultPrompt: DEFAULT_PROJECT_PROMPT,
        updatedAt: updated.updatedAt,
        isDefault: false,
      });
    }
    return buildPromptPayload(writeProjectPromptSettings(projectPromptPath, payload?.prompt));
  });

  ipcMain.handle("agent:getConnectors", (event) => {
    assertTrustedSender(event);
    return getConnectorsPayload();
  });

  ipcMain.handle("agent:setConnector", async (event, payload = {}) => {
    assertTrustedSender(event);
    const brokerConfig = getBrokerMcpByConnectorId(payload.id);
    if (!brokerConfig) {
      throw new Error(`Unsupported connector: ${String(payload.id || "")}`);
    }
    if (typeof payload.enabled !== "boolean") {
      throw new TypeError("Connector enabled flag must be a boolean.");
    }
    const current = readConnectorSettings(connectorsPath, appendLog);
    writeConnectorSettings(connectorsPath, {
      ...current,
      [brokerConfig.connectorId]: payload.enabled,
    });
    if (!payload.enabled) {
      clearBrokerMcpBridgeWorkspace(brokerConfig.id);
      if (brokerConfig.id === "ibkr") {
        if (typeof ibManager?.stopMcpBridge === "function") {
          ibManager.stopMcpBridge();
        }
      } else if (typeof brokerMcpManager?.stopMcpBridge === "function") {
        brokerMcpManager.stopMcpBridge(brokerConfig.id);
      }
    }
    return getConnectorsPayload();
  });

  ipcMain.handle("agent:getStatus", async (event) => {
    assertTrustedSender(event);
    const settings = await settingsStore.readIntegrationSettings();
    const profile = settings?.ai?.profiles?.[settings?.ai?.provider] || {};
    const agyProfile = settings?.ai?.profiles?.agy || {};
    const agyAvail = agyRunner.checkAvailability();
    const sessions = sessionStore.listConversations();
    const skills = scanSkills(projectRoot, getActiveDataDir());

    const isAgy = agyAvail.available;
    const agyVersion =
      isAgy && typeof agyRunner.getVersion === "function"
        ? agyRunner.getVersion(agyAvail.path)
        : null;
    const agyUpdateStatus =
      isAgy && typeof agyRunner.readUpdaterStatus === "function"
        ? agyRunner.readUpdaterStatus()
        : null;
    const modelId = isAgy ? resolveAgyModel(agyProfile.model) : profile.model || DEFAULT_AGY_MODEL;
    const model = isAgy ? formatAgyModelLabel(modelId) : profile.model || "default";
    const provider = isAgy ? "agy" : settings?.ai?.provider || "mock";

    return {
      provider,
      model,
      modelId,
      defaultEffort: DEFAULT_AGY_EFFORT,
      supportedEfforts: Array.from(VALID_EFFORTS),
      connectors: await getConnectorsPayload(),
      apiKeySet: isAgy ? true : Boolean(profile.apiKey),
      logDir: path.join(app.getPath("userData"), "agent", "logs"),
      skillsCount: skills.length,
      runtime: isAgy ? "agy" : "mock",
      agyAvailable: agyAvail.available,
      agyPath: agyAvail.path,
      agySource: isAgy ? "local" : null,
      agyVersion,
      agyUpdateStatus,
      sessionsCount: sessions.length,
    };
  });

  ipcMain.handle("agent:checkAgyUpdate", async (event) => {
    assertTrustedSender(event);
    if (typeof agyRunner.runUpdate !== "function") {
      return {
        ok: false,
        previousVersion: null,
        currentVersion: null,
        updated: false,
        upToDate: false,
        message: "Update check is not supported by current AgyRunner.",
      };
    }
    return agyRunner.runUpdate();
  });

  ipcMain.handle("agent:getCodexStatus", (event, refresh) => {
    assertTrustedSender(event);
    return codexRunner.getStatus({ refresh: refresh === true });
  });

  ipcMain.handle("agent:checkCodexUpdate", (event) => {
    assertTrustedSender(event);
    return codexRunner.runUpdate();
  });

  ipcMain.handle("agent:listConversations", (event) => {
    assertTrustedSender(event);
    return sessionStore.listConversations();
  });

  ipcMain.handle("agent:createConversation", (event, payload = {}) => {
    assertTrustedSender(event);
    const requestedProjectId =
      typeof payload.projectId === "string" && projectStore.getProject(payload.projectId)
        ? payload.projectId
        : null;
    const conv = sessionStore.createConversation({
      title: payload.title || "New Chat",
      projectId: requestedProjectId,
    });
    return { conversationId: conv.id, projectId: conv.projectId ?? null };
  });

  ipcMain.handle("agent:getConversation", (event, conversationId) => {
    assertTrustedSender(event);
    const stored = sessionStore.getConversation(conversationId);
    const activeConv =
      activeConversationObjects.get(conversationId) ||
      (stored ? activeConversationObjects.get(stored.id) : null);
    const conv = activeConv || stored;
    const activeRun = conv ? activeRunStates.get(conv.id) || null : null;
    return conv
      ? {
          conversationId: conv.id,
          title: conv.title,
          events: conv.events,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          agyConversationId: conv.agyConversationId,
          projectId: conv.projectId ?? null,
          pinned: Boolean(conv.pinned),
          pinnedAt: conv.pinned && conv.pinnedAt ? conv.pinnedAt : null,
          archived: Boolean(conv.archived),
          archivedAt: conv.archived && conv.archivedAt ? conv.archivedAt : null,
          activeRun: activeRun ? { ...activeRun } : null,
        }
      : null;
  });

  ipcMain.handle("agent:inspectConversation", (event, conversationId) => {
    assertTrustedSender(event);
    const stored = sessionStore.getConversation(conversationId);
    const conv =
      activeConversationObjects.get(conversationId) ||
      (stored ? activeConversationObjects.get(stored.id) : null) ||
      stored;
    return inspectConversationRecord(conv, {
      isConversationActive: Boolean(conv && activeConversations.has(conv.id)),
    });
  });

  ipcMain.handle("agent:deleteConversation", (event, conversationId) => {
    assertTrustedSender(event);
    return sessionStore.deleteConversation(conversationId);
  });

  ipcMain.handle("agent:updateConversation", (event, payload = {}) => {
    assertTrustedSender(event);
    const nextProjectId = Object.hasOwn(payload, "projectId")
      ? typeof payload.projectId === "string" && projectStore.getProject(payload.projectId)
        ? payload.projectId
        : payload.projectId === null
          ? null
          : undefined
      : undefined;
    return Boolean(
      sessionStore.updateConversation(payload.conversationId, {
        title: typeof payload.title === "string" ? payload.title : undefined,
        pinned: typeof payload.pinned === "boolean" ? payload.pinned : undefined,
        archived: typeof payload.archived === "boolean" ? payload.archived : undefined,
        ...(nextProjectId !== undefined ? { projectId: nextProjectId } : {}),
      }),
    );
  });

  ipcMain.handle("agent:stopRun", (event, runId) => {
    assertTrustedSender(event);
    const pending = runId ? pendingDispatchRuns.get(runId) : null;
    if (pending) {
      pendingCancelledRunIds.add(runId);
      pendingDispatchRuns.delete(runId);
      const conv = sessionStore.getConversation(pending.conversationId);
      if (conv) {
        const cancelledEvent = {
          type: "run_status",
          runId,
          cli: pending.cli,
          status: "cancelled",
        };
        conv.events.push(cancelledEvent);
        sessionStore.saveConversation(conv);
        send({ ...cancelledEvent, conversationId: conv.id });
      }
      activeConversations.delete(pending.conversationId);
      activeConversationObjects.delete(pending.conversationId);
      activeRunStates.delete(pending.conversationId);
      return true;
    }
    const stopped = codexRunner.abortRun(runId) || agyRunner.abortRun(runId);
    if (stopped) activeBridgeReleases.get(runId)?.();
    return stopped;
  });

  ipcMain.handle("agent:sendMessage", async (event, payload = {}) => {
    assertTrustedSender(event);
    const conversation = sessionStore.getConversation(payload.conversationId);
    if (!conversation) throw new Error("Conversation not found");
    if (activeConversations.has(conversation.id)) throw new Error("此会话已有运行中的请求。");

    const message = String(payload.message || "").trim();
    if (!message || message.length > 20000) throw new Error("Invalid message");
    const cli = payload.cli === undefined ? "agy" : payload.cli;
    if (cli !== "agy" && cli !== "codex") throw new Error("Unsupported Agent CLI");

    activeConversations.add(conversation.id);
    activeConversationObjects.set(conversation.id, conversation);
    let promptContext;
    let runId = null;
    let runStarted = false;
    try {
      let model;
      let modelLabel;
      let effort;
      const agyAvailable = cli === "agy" && agyRunner.checkAvailability().available;
      if (cli === "codex") {
        const status = await codexRunner.getStatus();
        if (!status.available) throw new Error("未检测到本机 Codex CLI。");
        if (status.error) throw new Error(status.error);
        const selection = status.models.find((item) => item.id === payload.model);
        if (!selection) throw new Error("请选择 Codex CLI 当前支持的模型。");
        model = selection.id;
        modelLabel = selection.label || selection.id;
        effort = payload.effort ?? selection.defaultEffort;
        if (effort !== null && !selection.efforts.some((option) => option.value === effort)) {
          throw new Error("所选 Codex 模型不支持该推理强度。");
        }
      } else if (agyAvailable) {
        const settings = await settingsStore.readIntegrationSettings();
        const agyProfile = settings?.ai?.profiles?.agy || {};
        effort = normalizeEffort(payload.effort);
        model = resolveAgyModel(payload.model || agyProfile.model);
        modelLabel = formatAgyModelLabel(model);
      }

      const sendConversationEvent = (eventPayload) =>
        send({ ...eventPayload, conversationId: conversation.id });

      const prompt = getPromptWithTranscript(message, conversation, cli);
      const now = new Date().toISOString();
      const userEvent = {
        type: "message",
        role: "user",
        cli,
        content: message,
        createdAt: now,
      };

      conversation.events.push(userEvent);
      if (conversation.title === "New Chat") {
        conversation.title = generateSmartTitle(message);
      }

      saveConversationWithValidProject(conversation);
      sendConversationEvent(userEvent);

      runId = `run_${Date.now()}_${++nextRunId}`;
      pendingDispatchRuns.set(runId, { conversationId: conversation.id, cli });
      activeRunStates.set(conversation.id, {
        runId,
        cli,
        ...(model ? { model } : {}),
        ...(modelLabel ? { modelLabel } : {}),
        ...(effort ? { effort } : {}),
        status: "running",
        streamingText: "",
        streamingThinking: "",
        createdAt: new Date().toISOString(),
      });
      sendConversationEvent({ type: "run_status", runId, cli, status: "running" });

      const stageOrder = payload?.stageOrder !== false;
      promptContext =
        cli === "codex" || agyAvailable
          ? await buildEffectivePromptAndAddDirs(
              prompt,
              payload?.connectors,
              cli,
              conversation.projectId ?? null,
              stageOrder,
            )
          : null;
      pendingDispatchRuns.delete(runId);
      if (pendingCancelledRunIds.delete(runId)) {
        activeRunStates.delete(conversation.id);
        promptContext?.releaseBridge?.();
        return { cancelled: true, runId };
      }

      if (!promptContext) {
        const errorMsg =
          "Antigravity CLI (agy) not found in system PATH or ~/.local/bin/agy. Please ensure agy is installed to enable real Agent execution.";
        const assistantEvent = {
          type: "message",
          role: "assistant",
          runId,
          cli: null,
          content: `⚠️ **Agy CLI 未找到**\n\n${errorMsg}`,
          createdAt: new Date().toISOString(),
        };
        conversation.events.push(assistantEvent);
        conversation.events.push({ type: "run_status", runId, cli, status: "error", error: errorMsg });
        saveConversationWithValidProject(conversation);
        sendConversationEvent(assistantEvent);
        sendConversationEvent({ type: "run_status", runId, cli, status: "error", error: errorMsg });
        activeConversations.delete(conversation.id);
        activeConversationObjects.delete(conversation.id);
        activeRunStates.delete(conversation.id);
        return { runId };
      }

      runStarted = true;
      startPromptRun({
        conversation,
        cli,
        runId,
        message,
        ...promptContext,
        effort,
        model,
        modelLabel,
        sendConversationEvent,
      });

      return { runId };
    } catch (error) {
      if (runId) pendingDispatchRuns.delete(runId);
      const cancelledDuringPrep = runId ? pendingCancelledRunIds.delete(runId) : false;
      promptContext?.releaseBridge?.();
      if (!cancelledDuringPrep) {
        if (runId && !runStarted) {
          const errorMsg = error?.message || String(error);
          const errorEvent = { type: "run_status", runId, cli, status: "error", error: errorMsg };
          conversation.events.push(errorEvent);
          saveConversationWithValidProject(conversation);
          send({ ...errorEvent, conversationId: conversation.id });
        }
        activeConversations.delete(conversation.id);
        activeConversationObjects.delete(conversation.id);
        activeRunStates.delete(conversation.id);
      }
      throw error;
    }
  });

  ipcMain.handle("agent:reverifyOptions", async (event, payload = {}) => {
    assertTrustedSender(event);
    return runOptionsReverification({
      symbol: payload.symbol,
      offline: Boolean(payload.offline),
      runtime,
      projectRoot,
      activeDataDir: getActiveDataDir(),
      appendLog,
    });
  });

  function cleanup() {
    for (const runId of pendingDispatchRuns.keys()) {
      pendingCancelledRunIds.add(runId);
    }
    pendingDispatchRuns.clear();
    activeConversations.clear();
    activeConversationObjects.clear();
    activeRunStates.clear();
    agyRunner.cleanup?.();
    codexRunner.cleanup();
    clearIbkrMcpBridgeWorkspace();
  }

  return {
    clearBrokerMcpBridgeWorkspace,
    clearIbkrMcpBridgeWorkspace,
    cleanup,
  };
}

module.exports = {
  createAgentRuntime,
  scanSkills,
  SKILL_MANIFESTS,
  DEFAULT_PROJECT_PROMPT,
  DEFAULT_SYSTEM_PROMPT,
  MAX_PROJECT_PROMPT_LENGTH,
  expandProjectPromptTemplate,
  readStarredSymbols,
};
