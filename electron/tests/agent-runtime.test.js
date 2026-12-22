const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createAgentRuntime } = require("../lib/agent-runtime");

test("AgentRuntime - handles conversation lifecycle and IPC registrations", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runtime-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const handlers = new Map();
  const mockIpcMain = {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
  };

  const mockApp = {
    getPath(name) {
      if (name === "userData") return tempDir;
      return tempDir;
    },
  };

  const mockSettingsStore = {
    readIntegrationSettings() {
      return {
        ai: {
          provider: "agy",
          profiles: { agy: { model: "default", apiKey: "" } },
        },
      };
    },
  };

  const mockSender = { id: 1 };
  const mockEvent = { sender: mockSender };

  createAgentRuntime({
    app: mockApp,
    ipcMain: mockIpcMain,
    settingsStore: mockSettingsStore,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
  });

  // Verify IPC channels registered
  assert.ok(handlers.has("agent:listSkills"));
  assert.ok(handlers.has("agent:getStatus"));
  assert.ok(handlers.has("agent:listConversations"));
  assert.ok(handlers.has("agent:createConversation"));
  assert.ok(handlers.has("agent:getConversation"));
  assert.ok(handlers.has("agent:deleteConversation"));
  assert.ok(handlers.has("agent:updateConversation"));
  assert.ok(handlers.has("agent:sendMessage"));
  assert.ok(handlers.has("agent:stopRun"));
  assert.ok(handlers.has("agent:reverifyOptions"));

  // Test reverifyOptions
  const reverifyRes = await handlers.get("agent:reverifyOptions")(mockEvent, {
    symbol: "NVDA",
    offline: true,
  });
  assert.equal(typeof reverifyRes.success, "boolean");
  if (reverifyRes.success) {
    assert.equal(reverifyRes.strategyData?.symbol, "NVDA");
  }

  // Test listSkills
  const skills = await handlers.get("agent:listSkills")(mockEvent);
  assert.ok(Array.isArray(skills));
  assert.ok(skills.length >= 3);
  const optionsAdvisor = skills.find((s) => s.id === "options-advisor");
  assert.ok(optionsAdvisor);
  assert.equal(optionsAdvisor.icon, "⚡");
  assert.ok(optionsAdvisor.examplePrompt.includes("/options-advisor"));

  // Test getStatus
  const status = await handlers.get("agent:getStatus")(mockEvent);
  assert.equal(typeof status.agyAvailable, "boolean");
  assert.equal(status.sessionsCount, 0);

  // Test createConversation
  const createRes = await handlers.get("agent:createConversation")(mockEvent, { title: "Test Chat" });
  assert.ok(createRes.conversationId);

  // Test listConversations
  const list = await handlers.get("agent:listConversations")(mockEvent);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, createRes.conversationId);
  assert.equal(list[0].title, "Test Chat");

  // Test getConversation
  const conv = await handlers.get("agent:getConversation")(mockEvent, createRes.conversationId);
  assert.equal(conv.conversationId, createRes.conversationId);
  assert.equal(conv.title, "Test Chat");

  // Test updateConversation
  await handlers.get("agent:updateConversation")(mockEvent, {
    conversationId: createRes.conversationId,
    title: "Updated Title",
  });
  const updatedConv = await handlers.get("agent:getConversation")(mockEvent, createRes.conversationId);
  assert.equal(updatedConv.title, "Updated Title");

  // Test deleteConversation
  const delRes = await handlers.get("agent:deleteConversation")(mockEvent, createRes.conversationId);
  assert.equal(delRes, true);
  const afterList = await handlers.get("agent:listConversations")(mockEvent);
  assert.equal(afterList.length, 0);
});

test("AgentRuntime - defaults agy model to Gemini 4 Hydrogen and normalizes max effort to xhigh", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runtime-model-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const handlers = new Map();
  const runCalls = [];
  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/mock/bin/agy" };
    },
    async runPrompt(params) {
      runCalls.push(params);
      params.onComplete({
        text: "ok",
        thinking: null,
        usage: null,
        durationSeconds: 0.1,
        agyConversationId: "agy-conv-1",
      });
      return { runId: params.runId };
    },
    abortRun() {
      return false;
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return {
          ai: {
            provider: "agy",
            profiles: { agy: { model: "default", apiKey: "" } },
          },
        };
      },
    },
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const status = await handlers.get("agent:getStatus")(mockEvent);
  assert.equal(status.model, "Gemini 4 Hydrogen");
  assert.equal(status.modelId, "gemini-4-hydrogen");
  assert.equal(status.defaultEffort, "medium");
  assert.deepEqual(status.supportedEfforts, ["low", "medium", "high", "xhigh"]);

  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Model Test",
  });

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "Test legacy max effort",
    effort: "max",
  });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "Test xhigh effort",
    effort: "xhigh",
  });

  assert.equal(runCalls.length, 2);
  assert.equal(runCalls[0].model, "gemini-4-hydrogen");
  assert.equal(runCalls[0].effort, "xhigh");
  assert.equal(runCalls[1].model, "gemini-4-hydrogen");
  assert.equal(runCalls[1].effort, "xhigh");
});

test("AgentRuntime - manages IBKR MCP connector toggle and injects snapshot context only when enabled", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runtime-connector-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const handlers = new Map();
  const runCalls = [];
  const ibRunCalls = [];
  let mcpConnected = false;

  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/mock/bin/agy" };
    },
    async runPrompt(params) {
      runCalls.push(params);
      params.onComplete({
        text: "done",
        thinking: null,
        usage: null,
        durationSeconds: 0.1,
        agyConversationId: "agy-conv-conn",
      });
      return { runId: params.runId };
    },
    abortRun() {
      return false;
    },
  };

  const mockIbManager = {
    getMcpAuthStatus() {
      return {
        connected: mcpConnected,
        expired: false,
        endpoint: "https://api.ibkr.com/v1/api/mcp-public",
        scope: "mcp.read",
        authorizedAt: mcpConnected ? "2026-11-13T10:00:00.000Z" : null,
        expiresAt: null,
        maskedAccountId: mcpConnected ? "U1***789" : null,
        hasRefreshToken: mcpConnected,
      };
    },
    async run(command, settings) {
      ibRunCalls.push({ command, settings });
      return {
        ok: true,
        provider: "mcp",
        toolsDiscovered: ["get_account_summary", "get_positions"],
        connection: {
          env: "paper",
          host: "https://api.ibkr.com/v1/api/mcp-public",
          accountId: "U1***789",
          connected: true,
          timestamp: "2026-11-13T12:00:00.000Z",
        },
        account: {
          netLiquidation: "125000.50",
          totalCashValue: "45000.00",
          availableFunds: "42000.00",
          buyingPower: "84000.00",
          excessLiquidity: "38000.00",
          currency: "USD",
        },
        positions: [
          {
            symbol: "NVDA",
            secType: "STK",
            position: "100",
            marketPrice: "140.00",
            marketValue: "14000.00",
            unrealizedPnl: "1200.00",
          },
        ],
      };
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return {
          ai: { provider: "agy", profiles: { agy: { model: "default", apiKey: "" } } },
        };
      },
      readIbSettings() {
        return {
          provider: "gateway",
          environment: "paper",
          mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
        };
      },
    },
    ibManager: mockIbManager,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  assert.ok(handlers.has("agent:getConnectors"));
  assert.ok(handlers.has("agent:setConnector"));

  // Default disabled
  const initialConnectors = await handlers.get("agent:getConnectors")(mockEvent);
  assert.equal(initialConnectors.ibkrMcp.enabled, false);

  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Connector Test",
  });

  // When disabled, no IBKR MCP call or context injection
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "Analyze NVDA",
  });
  assert.equal(ibRunCalls.length, 0);
  assert.doesNotMatch(runCalls[0].prompt, /Connected Tool Context: IBKR MCP/);
  assert.match(
    runCalls[0].prompt,
    /\[System Prompt\][\s\S]*搜索结果要加入引用来源[\s\S]*\[\/System Prompt\]/,
  );
  assert.match(runCalls[0].prompt, /Analyze NVDA$/);

  // Enable while unauthorized -> injects diagnostic note, no snapshot RPC call
  const enabledState = await handlers.get("agent:setConnector")(mockEvent, {
    id: "ibkrMcp",
    enabled: true,
  });
  assert.equal(enabledState.ibkrMcp.enabled, true);

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "Check my account",
  });
  assert.equal(ibRunCalls.length, 0);
  assert.match(runCalls[1].prompt, /OAuth not authorized/);
  assert.match(runCalls[1].prompt, /Check my account$/);

  // Authorize and send -> fetches IBKR MCP snapshot and injects masked context
  mcpConnected = true;
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "Check my NVDA position",
  });
  assert.equal(ibRunCalls.length, 1);
  assert.equal(ibRunCalls[0].command, "snapshot");
  assert.equal(ibRunCalls[0].settings.provider, "mcp");
  assert.match(runCalls[2].prompt, /Connected Tool Context: IBKR MCP/);
  assert.match(runCalls[2].prompt, /U1\*\*\*789/);
  assert.match(runCalls[2].prompt, /NetLiq=125000\.50/);
  assert.match(runCalls[2].prompt, /NVDA STK: qty=100, mktPrice=140\.00, mktValue=14000\.00, uPnL=1200\.00/);

  // Stored conversation user message remains clean without injected context
  const conv = await handlers.get("agent:getConversation")(mockEvent, conversationId);
  const userMsgs = conv.events.filter((e) => e.type === "message" && e.role === "user");
  assert.equal(userMsgs[2].content, "Check my NVDA position");

  // Disable again and verify unsupported connector validation
  const disabledState = await handlers.get("agent:setConnector")(mockEvent, {
    id: "ibkrMcp",
    enabled: false,
  });
  assert.equal(disabledState.ibkrMcp.enabled, false);
  await assert.rejects(
    () => handlers.get("agent:setConnector")(mockEvent, { id: "unknown", enabled: true }),
    /Unsupported connector/,
  );
});

test("AgentRuntime - exposes local agy version and update check handler", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runtime-version-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const handlers = new Map();
  let version = "1.5.7";
  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/Users/mock/.local/bin/agy" };
    },
    getVersion() {
      return version;
    },
    readUpdaterStatus() {
      return { success: true, message: "Up to date", updatedAt: "2026-11-13T12:00:00.000Z" };
    },
    async runUpdate() {
      const prev = version;
      version = "1.5.8";
      return {
        ok: true,
        previousVersion: prev,
        currentVersion: version,
        updated: true,
        upToDate: false,
        message: "Updated to 1.5.8",
      };
    },
    abortRun() {
      return false;
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const statusBefore = await handlers.get("agent:getStatus")(mockEvent);
  assert.equal(statusBefore.agySource, "local");
  assert.equal(statusBefore.agyVersion, "1.5.7");
  assert.equal(statusBefore.agyUpdateStatus.message, "Up to date");

  assert.ok(handlers.has("agent:checkAgyUpdate"));
  const updateRes = await handlers.get("agent:checkAgyUpdate")(mockEvent);
  assert.equal(updateRes.ok, true);
  assert.equal(updateRes.previousVersion, "1.5.7");
  assert.equal(updateRes.currentVersion, "1.5.8");
  assert.equal(updateRes.updated, true);

  const statusAfter = await handlers.get("agent:getStatus")(mockEvent);
  assert.equal(statusAfter.agyVersion, "1.5.8");
});

test("AgentRuntime - attaches consistent runId across token and final assistant message events", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runtime-stream-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const handlers = new Map();
  const sentEvents = [];
  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/Users/mock/.local/bin/agy" };
    },
    getVersion() {
      return "1.5.7";
    },
    readUpdaterStatus() {
      return null;
    },
    async runPrompt({ runId, onToken, onComplete }) {
      onToken({ delta: "hello", accumulated: "hello", stepIndex: 1 });
      onComplete({
        runId,
        agyConversationId: "agy-stream-1",
        text: "hello world",
        thinking: null,
        durationSeconds: 0.5,
        usage: null,
      });
      return { runId, text: "hello world" };
    },
    abortRun() {
      return false;
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    appendLog: () => {},
    getWindow: () => ({
      isDestroyed: () => false,
      webContents: {
        send(_channel, payload) {
          sentEvents.push(payload);
        },
      },
    }),
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Stream Test",
  });
  const { runId } = await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "hi",
    model: "gemini-4-neon",
    effort: "xhigh",
  });

  await new Promise((r) => setTimeout(r, 20));
  const tokenEvent = sentEvents.find((e) => e.type === "token");
  const finalMsgEvent = sentEvents.find((e) => e.type === "message" && e.role === "assistant");
  assert.ok(tokenEvent);
  assert.ok(finalMsgEvent);
  assert.equal(tokenEvent.runId, runId);
  assert.equal(tokenEvent.model, "gemini-4-neon");
  assert.equal(tokenEvent.modelLabel, "Gemini 4 Neon");
  assert.equal(tokenEvent.effort, "xhigh");
  assert.equal(finalMsgEvent.runId, runId);
  assert.equal(finalMsgEvent.model, "gemini-4-neon");
  assert.equal(finalMsgEvent.modelLabel, "Gemini 4 Neon");
  assert.equal(finalMsgEvent.effort, "xhigh");
  assert.equal(finalMsgEvent.content, "hello world");

  const persisted = await handlers.get("agent:getConversation")(mockEvent, conversationId);
  const persistedAssistant = persisted.events.find(
    (e) => e.type === "message" && e.role === "assistant",
  );
  assert.equal(persistedAssistant.model, "gemini-4-neon");
  assert.equal(persistedAssistant.modelLabel, "Gemini 4 Neon");
  assert.equal(persistedAssistant.effort, "xhigh");
});

test("AgentRuntime - isolates APP app-skills directory from repo dev-only skills and enforces disabled skill boundary", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-app-skills-test-"));
  const dataDir = path.join(tempDir, "data");
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // Seed app-skills inside isolated dataDir (one enabled, one disabled, one leftover dev skill)
  const appSkillsDir = path.join(dataDir, "app-skills");
  fs.mkdirSync(path.join(appSkillsDir, "options-advisor"), { recursive: true });
  fs.writeFileSync(
    path.join(appSkillsDir, "options-advisor", "SKILL.md"),
    "---\nname: options-advisor\ndescription: Options Advisor\n---\n",
  );
  fs.mkdirSync(path.join(appSkillsDir, "ib-skill"), { recursive: true });
  fs.writeFileSync(
    path.join(appSkillsDir, "ib-skill", "SKILL.md.disabled"),
    "---\nname: ib-skill\ndescription: IB Skill\n---\n",
  );
  fs.mkdirSync(path.join(appSkillsDir, "code-review"), { recursive: true });
  fs.writeFileSync(
    path.join(appSkillsDir, "code-review", "SKILL.md"),
    "---\nname: code-review\ndescription: Dev Skill\n---\n",
  );

  const handlers = new Map();
  const runPrompts = [];
  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/Users/mock/.local/bin/agy" };
    },
    async runPrompt({ prompt, runId, onComplete }) {
      runPrompts.push(prompt);
      onComplete({ text: "ok", thinking: null, durationSeconds: 0.1, usage: null });
      return { runId, text: "ok" };
    },
    abortRun() {
      return false;
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    dataDir,
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const listedSkills = await handlers.get("agent:listSkills")(mockEvent);
  assert.deepEqual(
    listedSkills.map((s) => s.id),
    ["options-advisor"],
  );

  const status = await handlers.get("agent:getStatus")(mockEvent);
  assert.equal(status.skillsCount, 1);

  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Skills Isolation Test",
  });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "Scan NVDA",
  });
  assert.equal(runPrompts.length, 1);
  assert.match(runPrompts[0], /Ignore disabled app skills \(ib-skill\)/);
  assert.match(runPrompts[0], /code-review, react-router/);
});

test("AgentRuntime - attaches loopback IBKR MCP plugin dir, discovers read-only tools, normalizes MCP tool_call events, and cleans up on disable", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-mcp-bridge-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const handlers = new Map();
  const sentEvents = [];
  const runCalls = [];
  let stopBridgeCalled = 0;
  const stagedConfigs = [];
  const bridgeModes = [];
  let releaseCount = 0;

  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/mock/bin/agy" };
    },
    async runPrompt(params) {
      runCalls.push(params);
      const configPath = path.join(params.addDirs[0], ".agents", "plugins", "ibkr", "mcp_config.json");
      stagedConfigs.push(JSON.parse(fs.readFileSync(configPath, "utf8")));
      params.onToolCall({
        callId: "call-mcp-1",
        stepIndex: 1,
        toolName: "call_mcp_tool",
        args: {
          ServerName: "ibkr_readonly",
          ToolName: "get_market_data",
          Arguments: { symbol: "NVDA" },
        },
      });
      params.onToolResult({
        callId: "call-mcp-1",
        stepIndex: 1,
        toolName: "call_mcp_tool",
        args: {},
        output: '{"lastPrice": 190.2}',
        durationSeconds: 0.4,
        status: "success",
      });
      params.onComplete({
        text: "NVDA 实时价格 190.2",
        thinking: null,
        usage: null,
        durationSeconds: 0.5,
        agyConversationId: "conv-mcp-1",
      });
      return { runId: params.runId };
    },
    abortRun() {
      return false;
    },
  };

  const mockIbManager = {
    getMcpAuthStatus() {
      return {
        connected: true,
        expired: false,
        endpoint: "https://api.ibkr.com/v1/api/mcp-public",
        scope: "mcp.read",
        authorizedAt: "2026-11-13T10:00:00.000Z",
        expiresAt: null,
        maskedAccountId: "U1***999",
        hasRefreshToken: true,
      };
    },
    async openMcpBridgeTurn(_settings, { stageOrder }) {
      bridgeModes.push(stageOrder);
      return {
        url: "http://127.0.0.1:54321/mcp/testsecret",
        release() {
          releaseCount += 1;
        },
      };
    },
    stopMcpBridge() {
      stopBridgeCalled += 1;
      return { stopped: true };
    },
    async listMcpTools() {
      return {
        ok: true,
        tools: [
          {
            name: "get_market_data",
            description: "Real-time market quote",
            category: "market_data",
          },
          {
            name: "get_historical_data",
            description: "Daily & intraday OHLCV bars",
            category: "historical",
          },
          {
            name: "get_option_chain",
            description: "Option chains and Greeks",
            category: "options_contracts",
          },
        ],
        blockedTools: ["place_order"],
      };
    },
    async run() {
      throw new Error("Unexpected pre-turn snapshot call when live MCP bridge is attached");
    },
  };

  const runtimeHandle = createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {
          provider: "mcp",
          environment: "live",
          mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
        };
      },
    },
    ibManager: mockIbManager,
    appendLog: () => {},
    getWindow: () => ({
      isDestroyed: () => false,
      webContents: {
        send(_channel, event) {
          sentEvents.push(event);
        },
      },
    }),
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  await handlers.get("agent:setConnector")(mockEvent, { id: "ibkrMcp", enabled: true });
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Live MCP Test",
  });

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "查询 NVDA 实时报价",
  });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(runCalls.length, 1);
  const mcpWorkspaceDir = path.join(tempDir, "agent", "mcp-bridge");
  assert.equal(path.dirname(runCalls[0].addDirs[0]), mcpWorkspaceDir);
  assert.match(runCalls[0].prompt, /Live MCP Server: ServerName="ibkr_readonly"/);
  assert.match(runCalls[0].prompt, /Positions & Balances: not preloaded/);
  assert.doesNotMatch(runCalls[0].prompt, /Positions: 0/);
  assert.match(runCalls[0].prompt, /get_market_data/);
  assert.match(runCalls[0].prompt, /get_historical_data/);
  assert.match(runCalls[0].prompt, /get_option_chain/);

  assert.equal(fs.existsSync(runCalls[0].addDirs[0]), false);
  const [stagedConfig] = stagedConfigs;
  assert.equal(stagedConfig.mcpServers.readonly.url, "http://127.0.0.1:54321/mcp/testsecret");
  assert.equal(stagedConfig.mcpServers.ibkr.url, "http://127.0.0.1:54321/mcp/testsecret");
  assert.equal(stagedConfig.mcpServers.ibkr_readonly.url, "http://127.0.0.1:54321/mcp/testsecret");
  assert.match(runCalls[0].prompt, /REVIEW_AND_APPROVE staging via create_order_instruction/);
  assert.deepEqual(bridgeModes, [true]);
  assert.equal(releaseCount, 1);

  const mcpToolCallEvent = sentEvents.find((e) => e.type === "tool_call");
  assert.equal(mcpToolCallEvent.skillId, "ibkr_readonly");
  assert.equal(mcpToolCallEvent.actionId, "get_market_data");
  assert.deepEqual(mcpToolCallEvent.args, { symbol: "NVDA" });

  const mcpToolResultEvent = sentEvents.find((e) => e.type === "tool_result");
  assert.equal(mcpToolResultEvent.elapsedMs, 400);
  assert.equal(typeof mcpToolResultEvent.completedAt, "string");
  assert.ok(!Number.isNaN(Date.parse(mcpToolResultEvent.completedAt)));

  // Disabling connector clears staged plugin workspace and stops bridge
  await handlers.get("agent:setConnector")(mockEvent, { id: "ibkrMcp", enabled: false });
  assert.equal(stopBridgeCalled, 1);
  assert.equal(
    fs.existsSync(path.join(mcpWorkspaceDir, ".agents", "plugins", "ibkr")),
    false,
  );

  // Re-enabling opens normal turns with staging allowlisted directly without an extra dialog gate.
  await handlers.get("agent:setConnector")(mockEvent, { id: "ibkrMcp", enabled: true });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "创建一条待审批订单",
  });
  assert.deepEqual(bridgeModes, [true, true]);
  assert.match(runCalls[1].prompt, /REVIEW_AND_APPROVE staging via create_order_instruction/);
  assert.notEqual(runCalls[1].addDirs[0], runCalls[0].addDirs[0]);
  assert.equal(releaseCount, 2);
  runtimeHandle.cleanup();
  assert.equal(
    fs.existsSync(path.join(mcpWorkspaceDir, ".agents", "plugins", "ibkr")),
    false,
  );
});

test("AgentRuntime - emits user message & running status immediately and caps cold listMcpTools latency when bridge is attached", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-mcp-fast-dispatch-"));
  let releaseDelayedCatalog;
  const delayedCatalogPromise = new Promise((resolve) => {
    releaseDelayedCatalog = resolve;
  });
  t.after(() => {
    releaseDelayedCatalog?.({ ok: true, tools: [] });
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();
  const sentEvents = [];
  const runCalls = [];
  const eventsObservedAtBridgeOpen = [];

  const runtimeHandle = createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {
          provider: "mcp",
          environment: "live",
          mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
        };
      },
    },
    ibManager: {
      getMcpAuthStatus() {
        return {
          connected: true,
          expired: false,
          endpoint: "https://api.ibkr.com/v1/api/mcp-public",
          scope: "mcp.read",
          maskedAccountId: "U1***999",
          hasRefreshToken: true,
        };
      },
      async openMcpBridgeTurn() {
        eventsObservedAtBridgeOpen.push(...sentEvents.map((item) => item.type));
        return {
          url: "http://127.0.0.1:54321/mcp/fastdispatch",
          release() {},
        };
      },
      listMcpTools() {
        return delayedCatalogPromise;
      },
      async run() {
        throw new Error("Unexpected pre-turn snapshot call");
      },
    },
    appendLog: () => {},
    getWindow: () => ({
      isDestroyed: () => false,
      webContents: {
        send(_channel, event) {
          sentEvents.push(event);
        },
      },
    }),
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: {
      checkAvailability() {
        return { available: true, path: "/usr/local/bin/agy" };
      },
      async runPrompt(params) {
        runCalls.push(params);
        params.onComplete({
          text: "ok",
          thinking: null,
          usage: null,
          durationSeconds: 0.1,
          agyConversationId: "conv-fast-1",
        });
        return { runId: params.runId };
      },
      abortRun() {
        return false;
      },
    },
  });

  const mockEvent = { sender: { id: 1 } };
  await handlers.get("agent:setConnector")(mockEvent, { id: "ibkrMcp", enabled: true });
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Fast Dispatch Test",
  });

  const startedAt = Date.now();
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "分析 AAPL 走势",
  });
  const elapsedMs = Date.now() - startedAt;

  assert.equal(runCalls.length, 1);
  assert.equal(elapsedMs < 350, true, `expected sendMessage < 350ms, got ${elapsedMs}ms`);
  assert.deepEqual(eventsObservedAtBridgeOpen.slice(0, 2), ["message", "run_status"]);
  assert.match(runCalls[0].prompt, /Live MCP Server: ServerName="ibkr_readonly"/);
  runtimeHandle.cleanup();
});

test("AgentRuntime - cancelling during pre-spawn bridge setup aborts before spawning CLI and releases bridge", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-mcp-prespawn-stop-"));
  let releaseOpenBridge;
  let bridgeReleased = false;
  const openBridgePromise = new Promise((resolve) => {
    releaseOpenBridge = resolve;
  });
  t.after(() => {
    releaseOpenBridge?.({
      url: "http://127.0.0.1:54321/mcp/cleanup",
      release() {
        bridgeReleased = true;
      },
    });
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();
  const sentEvents = [];
  const runCalls = [];

  const runtimeHandle = createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {
          provider: "mcp",
          environment: "live",
          mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
        };
      },
    },
    ibManager: {
      getMcpAuthStatus() {
        return { connected: true, expired: false, maskedAccountId: "U1***999" };
      },
      openMcpBridgeTurn() {
        return openBridgePromise;
      },
      async listMcpTools() {
        return { ok: true, tools: [] };
      },
    },
    appendLog: () => {},
    getWindow: () => ({
      isDestroyed: () => false,
      webContents: {
        send(_channel, event) {
          sentEvents.push(event);
        },
      },
    }),
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: {
      checkAvailability() {
        return { available: true, path: "/usr/local/bin/agy" };
      },
      async runPrompt(params) {
        runCalls.push(params);
        return { runId: params.runId };
      },
      abortRun() {
        return false;
      },
    },
  });

  const mockEvent = { sender: { id: 1 } };
  await handlers.get("agent:setConnector")(mockEvent, { id: "ibkrMcp", enabled: true });
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Pre-spawn Stop Test",
  });

  const sendPromise = handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "取消测试",
  });

  // Wait until running run_status event is emitted while openMcpBridgeTurn is still pending.
  for (let i = 0; i < 20 && !sentEvents.some((e) => e.type === "run_status"); i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  const runningEvt = sentEvents.find((e) => e.type === "run_status" && e.status === "running");
  assert.ok(runningEvt?.runId, "expected running run_status event before spawn");

  const stopped = await handlers.get("agent:stopRun")(mockEvent, runningEvt.runId);
  assert.equal(stopped, true);
  assert.equal(
    sentEvents.some(
      (e) => e.type === "run_status" && e.runId === runningEvt.runId && e.status === "cancelled",
    ),
    true,
  );

  releaseOpenBridge({
    url: "http://127.0.0.1:54321/mcp/cancelled",
    release() {
      bridgeReleased = true;
    },
  });
  const sendRes = await sendPromise;
  assert.equal(sendRes.cancelled, true);
  assert.equal(runCalls.length, 0);
  assert.equal(bridgeReleased, true);

  runtimeHandle.cleanup();
});

test("AgentRuntime - persists global project prompt with default citation rule and injects into runs", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-project-prompt-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const {
    createAgentRuntime,
    DEFAULT_PROJECT_PROMPT,
    DEFAULT_SYSTEM_PROMPT,
  } = require("../lib/agent-runtime");
  const handlers = new Map();
  const runCalls = [];

  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/usr/local/bin/agy" };
    },
    getVersion() {
      return "1.6.0";
    },
    readUpdaterStatus() {
      return null;
    },
    async runPrompt(params) {
      runCalls.push(params);
      params.onComplete({
        text: "done",
        thinking: null,
        usage: null,
        durationSeconds: 0.1,
        agyConversationId: "conv-prompt-1",
      });
      return { runId: params.runId };
    },
    abortRun() {
      return false;
    },
  };

  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const starredPath = path.join(dataDir, "starred.json");
  fs.writeFileSync(starredPath, JSON.stringify(["nvda", "aapl", "NVDA"]), "utf8");

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
    },
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    dataDir,
    getDataDir: () => dataDir,
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const initialPrompt = await handlers.get("agent:getProjectPrompt")(mockEvent);
  assert.equal(initialPrompt.prompt, DEFAULT_PROJECT_PROMPT);
  assert.equal(initialPrompt.maxLength, 16000);
  assert.ok(initialPrompt.prompt.length <= initialPrompt.maxLength);
  assert.match(initialPrompt.prompt, /搜索结果要加入引用来源/);
  assert.match(initialPrompt.prompt, /\{\{starred\}\}/);
  assert.match(initialPrompt.prompt, /# Inversion｜第一性原理 × 逆向红队与期权风控剧本/);
  assert.equal(initialPrompt.isDefault, true);
  assert.deepEqual(initialPrompt.starredSymbols, ["NVDA", "AAPL"]);

  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Project Prompt Chat",
    projectId: "proj_us_discretionary",
  });

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "扫描星标机会",
  });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(runCalls.length, 1);
  assert.match(runCalls[0].prompt, /\[System Prompt\]\n搜索结果要加入引用来源/);
  assert.match(runCalls[0].prompt, /\[Project Prompt: 中长线期权策略\]\n搜索结果要加入引用来源/);
  assert.match(runCalls[0].prompt, /对应当前星标列表：NVDA, AAPL/);
  assert.match(
    runCalls[0].prompt,
    /# Inversion｜第一性原理 × 逆向红队与期权风控剧本[\s\S]*账户外持仓由用户在本机会话或配置中显式声明，不作硬编码假设。\n\[\/Project Prompt\]/,
  );
  assert.doesNotMatch(runCalls[0].prompt, /\{\{starred\}\}/);
  assert.match(runCalls[0].prompt, /扫描星标机会$/);

  const conv = await handlers.get("agent:getConversation")(mockEvent, conversationId);
  const userMsg = conv.events.find((e) => e.type === "message" && e.role === "user");
  assert.equal(userMsg.content, "扫描星标机会");
  assert.equal(conv.projectId, "proj_us_discretionary");

  // Updating starred.json takes effect dynamically on the very next send without touching template
  fs.writeFileSync(starredPath, JSON.stringify(["TSLA", "MSFT"]), "utf8");
  const saved = await handlers.get("agent:saveProjectPrompt")(mockEvent, {
    prompt: "搜索结果要加入引用来源\n当前星标列表: {{starred}}",
  });
  assert.equal(saved.isDefault, false);
  assert.equal(saved.prompt, "搜索结果要加入引用来源\n当前星标列表: {{starred}}");
  assert.deepEqual(saved.starredSymbols, ["TSLA", "MSFT"]);

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "继续",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.match(
    runCalls[1].prompt,
    /\[Project Prompt: 中长线期权策略\]\n搜索结果要加入引用来源\n当前星标列表: TSLA, MSFT\n\[\/Project Prompt\]/,
  );

  // Empty starred list resolves gracefully to readable placeholder text
  fs.writeFileSync(starredPath, JSON.stringify([]), "utf8");
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "再扫一次",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.match(runCalls[2].prompt, /当前星标列表: （当前无星标标的）/);

  // Saving empty clears project prompt injection without reverting to default
  const cleared = await handlers.get("agent:saveProjectPrompt")(mockEvent, { prompt: "   " });
  assert.equal(cleared.prompt, "");
  assert.equal(cleared.isDefault, false);

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "测试清空后",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.doesNotMatch(runCalls[3].prompt, /\[Project Prompt/);

  // Oversized starred.json list is bounded when formatting prompt context
  const manySymbols = Array.from({ length: 205 }, (_, i) => `SYM${i + 1}`);
  fs.writeFileSync(starredPath, JSON.stringify(manySymbols), "utf8");
  await handlers.get("agent:saveProjectPrompt")(mockEvent, {
    prompt: "星标清单: {{starred}}",
  });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "测试截断",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.match(runCalls[4].prompt, /SYM200 \(\+5 more\)/);
  assert.doesNotMatch(runCalls[4].prompt, /SYM201/);

  // System prompt stays persisted independently and applies across all projects & ungrouped chats
  const initialSys = await handlers.get("agent:getSystemPrompt")(mockEvent);
  assert.equal(initialSys.prompt, DEFAULT_SYSTEM_PROMPT);
  const savedSys = await handlers.get("agent:saveSystemPrompt")(mockEvent, {
    prompt: "全局系统规范：必须优先 Moomoo CLI 扫描 {{starred}}",
  });
  assert.equal(savedSys.isDefault, false);

  const shortTermProj = await handlers.get("agent:createProject")(mockEvent, {
    name: "短期期权机会",
    icon: "⚡",
    prompt: "只看 7-21 DTE 短期事件机会",
  });
  assert.equal(shortTermProj.name, "短期期权机会");

  const { conversationId: shortConvId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "短期扫描",
    projectId: shortTermProj.id,
  });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId: shortConvId,
    message: "找 NVDA 本周期权",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.match(runCalls[5].prompt, /\[System Prompt\]\n全局系统规范：必须优先 Moomoo CLI 扫描/);
  assert.match(
    runCalls[5].prompt,
    /\[Project Prompt: 短期期权机会\]\n只看 7-21 DTE 短期事件机会\n\[\/Project Prompt\]/,
  );
  assert.doesNotMatch(runCalls[5].prompt, /中长线期权策略/);

  // Deleting a project keeps its conversations intact as ungrouped free chats (System Prompt only)
  const deletedProject = await handlers.get("agent:deleteProject")(mockEvent, {
    projectId: shortTermProj.id,
  });
  assert.equal(deletedProject, true);
  const orphanAfterDelete = await handlers.get("agent:getConversation")(mockEvent, shortConvId);
  assert.ok(orphanAfterDelete);
  assert.equal(orphanAfterDelete.projectId, null);
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId: shortConvId,
    message: "自由对话测试",
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.match(runCalls[6].prompt, /\[System Prompt\]\n全局系统规范/);
  assert.doesNotMatch(runCalls[6].prompt, /\[Project Prompt/);
});

test("AgentRuntime - migrates legacy sessions and legacy project-prompt.json into 中长线期权策略 once", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-project-migrate-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const agentDir = path.join(tempDir, "agent");
  const sessionsDir = path.join(agentDir, "sessions");
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.writeFileSync(
    path.join(agentDir, "project-prompt.json"),
    JSON.stringify({ prompt: "历史自定义策略约束", updatedAt: "2026-11-20T00:00:00.000Z" }),
  );
  fs.writeFileSync(
    path.join(sessionsDir, "session_conv_legacy_1.json"),
    JSON.stringify({
      id: "conv_legacy_1",
      title: "历史持仓复盘",
      createdAt: "2026-11-20T01:00:00.000Z",
      updatedAt: "2026-11-20T02:00:00.000Z",
      events: [{ type: "message", role: "user", content: "复盘持仓" }],
    }),
  );

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();
  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
    },
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
  });

  const mockEvent = { sender: { id: 1 } };
  const projects = await handlers.get("agent:listProjects")(mockEvent);
  assert.equal(projects.length, 1);
  assert.equal(projects[0].id, "proj_us_discretionary");
  assert.equal(projects[0].name, "中长线期权策略");
  assert.equal(projects[0].prompt, "历史自定义策略约束");

  const conversations = await handlers.get("agent:listConversations")(mockEvent);
  assert.equal(conversations.length, 1);
  assert.equal(conversations[0].id, "conv_legacy_1");
  assert.equal(conversations[0].projectId, "proj_us_discretionary");
});

test("AgentRuntime - updateConversation metadata, inspectConversation by ID/UUID, and enriched audit logs", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-inspect-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();
  let callCount = 0;

  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/usr/local/bin/agy" };
    },
    getVersion() {
      return "1.6.0";
    },
    readUpdaterStatus() {
      return null;
    },
    async runPrompt(params) {
      callCount += 1;
      if (callCount === 1) {
        params.onToolCall?.({
          callId: "inspect_call_1",
          stepIndex: 1,
          toolName: "read_file",
          args: { AbsolutePath: "/repo/.agent/skills/options-advisor/SKILL.md" },
        });
        params.onToolResult?.({
          callId: "inspect_call_1",
          stepIndex: 1,
          toolName: "read_file",
          output: { candidate: "NVDA 120P" },
          durationSeconds: 0.185,
          status: "success",
        });
        params.onComplete?.({
          text: "已完成评估",
          thinking: "",
          agyConversationId: "aaaa1111-bbbb-2222-cccc-333333333333",
        });
        return;
      }

      params.onToolCall?.({
        callId: "inspect_call_2",
        stepIndex: 1,
        toolName: "call_mcp_tool",
        args: {
          ServerName: "ibkr_readonly",
          ToolName: "get_market_data",
          Arguments: { symbol: "NVDA" },
        },
      });
      params.onError?.(new Error("Simulated timeout"));
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    ibManager: null,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Inspect Me",
  });

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "使用 /options-advisor 分析 NVDA 并运行 /usr/bin/python",
  });
  await new Promise((r) => setTimeout(r, 20));

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "再查一次行情",
  });
  await new Promise((r) => setTimeout(r, 20));

  const updatedOk = await handlers.get("agent:updateConversation")(mockEvent, {
    conversationId,
    pinned: true,
    archived: false,
    title: "NVDA Inspect Pin",
  });
  assert.equal(updatedOk, true);

  const inspectedById = await handlers.get("agent:inspectConversation")(mockEvent, conversationId);
  assert.ok(inspectedById);
  assert.equal(inspectedById.conversationId, conversationId);
  assert.equal(inspectedById.agyConversationId, "aaaa1111-bbbb-2222-cccc-333333333333");
  assert.equal(inspectedById.pinned, true);
  assert.equal(inspectedById.archived, false);
  assert.equal(inspectedById.title, "NVDA Inspect Pin");
  assert.ok(inspectedById.skillsUsed.includes("options-advisor"));
  assert.ok(!inspectedById.skillsUsed.includes("usr"));
  assert.ok(!inspectedById.skillsUsed.includes("bin"));
  assert.ok(inspectedById.skillsUsed.includes("ibkr_readonly"));
  assert.equal(inspectedById.toolCalls.length, 2);
  assert.equal(inspectedById.toolSummary.length, 2);
  assert.equal(inspectedById.auditRuns.length, 2);
  assert.equal(inspectedById.auditRuns[0].status, "done");
  assert.equal(inspectedById.auditRuns[1].status, "error");
  assert.match(inspectedById.auditRuns[1].error, /Simulated timeout/);

  // Inspecting via Agy UUID resolves the same conversation audit report
  const inspectedByUuid = await handlers.get("agent:inspectConversation")(
    mockEvent,
    "aaaa1111-bbbb-2222-cccc-333333333333",
  );
  assert.ok(inspectedByUuid);
  assert.equal(inspectedByUuid.conversationId, conversationId);

  const fetchedByUuid = await handlers.get("agent:getConversation")(
    mockEvent,
    "aaaa1111-bbbb-2222-cccc-333333333333",
  );
  assert.ok(fetchedByUuid);
  assert.equal(fetchedByUuid.conversationId, conversationId);
});

test("AgentAudit - classifies Moomoo CLI vs IBKR MCP tool calls in inspectConversation and daily JSONL", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-moomoo-audit-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const { classifyToolCall, extractMoomooCliAction } = require("../lib/agent-audit");
  assert.equal(
    extractMoomooCliAction("/Users/tester/.moomoo/bin/moomoo option chain US.NVDA --format json"),
    "option chain",
  );
  assert.equal(
    extractMoomooCliAction("env moomoo snapshot US.AAPL US.MSFT --format json"),
    "snapshot",
  );
  assert.equal(extractMoomooCliAction("cat .agents/skills/moomoo-options/SKILL.md"), null);
  assert.deepEqual(
    classifyToolCall({
      skillId: "run_command",
      actionId: "run_command",
      args: { CommandLine: "AGY_ACCOUNT=a1 moomoo option-underlying-overview --codes US.AAPL" },
    }),
    {
      provider: "moomoo_cli",
      displaySkillId: "moomoo-cli",
      displayActionId: "option-underlying-overview",
    },
  );

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();

  const mockAgyRunner = {
    checkAvailability() {
      return { available: true, path: "/usr/local/bin/agy" };
    },
    getVersion() {
      return "1.6.0";
    },
    readUpdaterStatus() {
      return null;
    },
    async runPrompt(params) {
      params.onToolCall?.({
        callId: "moomoo_call_1",
        stepIndex: 1,
        toolName: "run_command",
        args: { CommandLine: "/Users/tester/.moomoo/bin/moomoo snapshot US.NVDA --format json" },
      });
      params.onToolResult?.({
        callId: "moomoo_call_1",
        stepIndex: 1,
        toolName: "run_command",
        output: "{\"code\":\"US.NVDA\"}",
        durationSeconds: 0.24,
        status: "success",
      });
      params.onToolCall?.({
        callId: "ibkr_call_1",
        stepIndex: 2,
        toolName: "call_mcp_tool",
        args: {
          ServerName: "ibkr_readonly",
          ToolName: "get_market_data",
          Arguments: { symbol: "NVDA" },
        },
      });
      params.onToolResult?.({
        callId: "ibkr_call_1",
        stepIndex: 2,
        toolName: "call_mcp_tool",
        output: "{\"last\":140.5}",
        durationSeconds: 1.85,
        status: "success",
      });
      params.onComplete?.({
        text: "对比完成",
        thinking: "",
        durationSeconds: 2.5,
      });
    },
  };

  createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    ibManager: null,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Moomoo vs IBKR Timing",
  });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "对比 NVDA 报价耗时",
  });
  await new Promise((r) => setTimeout(r, 25));

  const inspected = await handlers.get("agent:inspectConversation")(mockEvent, conversationId);
  assert.ok(inspected);
  assert.ok(inspected.skillsUsed.includes("moomoo-cli"));
  assert.ok(inspected.skillsUsed.includes("ibkr_readonly"));
  assert.equal(inspected.providerSummary.length, 2);

  const ibkrSummary = inspected.providerSummary.find((p) => p.provider === "ibkr_mcp");
  const moomooSummary = inspected.providerSummary.find((p) => p.provider === "moomoo_cli");
  assert.equal(ibkrSummary.count, 1);
  assert.equal(ibkrSummary.totalElapsedMs, 1850);
  assert.equal(moomooSummary.count, 1);
  assert.equal(moomooSummary.totalElapsedMs, 240);

  const moomooActionRow = inspected.toolSummary.find((row) => row.skillId === "moomoo-cli");
  assert.ok(moomooActionRow);
  assert.equal(moomooActionRow.actionId, "snapshot");
  assert.equal(moomooActionRow.provider, "moomoo_cli");

  assert.equal(inspected.auditRuns.length, 1);
  assert.equal(inspected.auditRuns[0].toolCalls[0].provider, "moomoo_cli");
  assert.equal(inspected.auditRuns[0].toolCalls[0].displayActionId, "snapshot");
  assert.equal(inspected.auditRuns[0].toolCalls[1].provider, "ibkr_mcp");
});

test("AgentAudit - clamps inflated legacy session durationSeconds to actual turn wall span", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-audit-span-clamp-"));
  try {
    const { createAgentAuditService } = require("../lib/agent-audit");
    const logsDir = path.join(tempDir, "logs");
    const audit = createAgentAuditService({ getLogsDir: () => logsDir });

    audit.appendAuditLog({
      conversationId: "conv_span_1",
      agyConversationId: "agy-conv-span-1",
      runId: "run_span_1",
      status: "done",
      cli: "agy",
      model: "gemini-4-hydrogen",
      effort: "high",
      toolCallCount: 6,
      durationSeconds: 50075,
      timestamp: "2026-11-24T00:10:51.000Z",
    });

    const inspected = audit.inspectConversationRecord({
      id: "conv_span_1",
      agyConversationId: "agy-conv-span-1",
      title: "Duration Clamp",
      events: [
        {
          type: "message",
          role: "user",
          cli: "agy",
          content: "查持仓",
          createdAt: "2026-11-24T00:10:05.000Z",
        },
        {
          type: "message",
          role: "assistant",
          runId: "run_span_1",
          cli: "agy",
          content: "完成",
          createdAt: "2026-11-24T00:10:51.000Z",
        },
      ],
    });

    assert.equal(inspected.auditRuns.length, 1);
    assert.equal(inspected.auditRuns[0].durationSeconds, 46);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("AgentAudit - resolves orphaned tool_call status to ended/cancelled instead of stale pending", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-audit-orphan-tool-"));
  try {
    const { createAgentAuditService } = require("../lib/agent-audit");
    const audit = createAgentAuditService({ getLogsDir: () => path.join(tempDir, "logs") });

    const conv = {
      id: "conv_orphan_1",
      title: "Orphan Tool Status",
      events: [
        {
          type: "message",
          role: "user",
          cli: "agy",
          content: "查期权参数",
          createdAt: "2026-11-23T10:22:20.000Z",
        },
        {
          type: "tool_call",
          runId: "run_old_1",
          callId: "call_old_done",
          skillId: "ibkr_readonly",
          actionId: "get_option_parameters",
          args: { underlying_contract_id: 4391 },
          createdAt: "2026-11-23T10:22:28.000Z",
        },
        {
          type: "message",
          role: "assistant",
          runId: "run_old_1",
          cli: "agy",
          content: "已结束",
          createdAt: "2026-11-23T10:22:45.000Z",
        },
        {
          type: "tool_call",
          runId: "run_old_cancelled",
          callId: "call_old_cancelled",
          skillId: "ibkr_readonly",
          actionId: "get_market_data",
          args: { symbol: "NVDA" },
          createdAt: "2026-11-23T10:23:00.000Z",
        },
        {
          type: "run_status",
          runId: "run_old_cancelled",
          status: "cancelled",
        },
        {
          type: "tool_call",
          runId: "run_live_1",
          callId: "call_interrupted_without_end",
          skillId: "ibkr_readonly",
          actionId: "get_account_summary",
          args: {},
          createdAt: "2026-11-23T10:24:00.000Z",
        },
      ],
    };

    const idleInspection = audit.inspectConversationRecord(conv, { isConversationActive: false });
    assert.deepEqual(
      idleInspection.toolCalls.map((item) => item.status),
      ["ended", "cancelled", "ended"],
    );

    const activeInspection = audit.inspectConversationRecord(conv, { isConversationActive: true });
    assert.deepEqual(
      activeInspection.toolCalls.map((item) => item.status),
      ["ended", "cancelled", "pending"],
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("AgentProjectStore - fails closed on corrupt projects.json without overwriting existing file", (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-project-corrupt-"));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const { AgentProjectStore } = require("../lib/agent-project-store");
  const projectsPath = path.join(tempDir, "projects.json");
  const corruptRaw = "{corrupt json preserve me";
  fs.writeFileSync(projectsPath, corruptRaw, "utf8");

  const store = new AgentProjectStore({ projectsPath, log: () => {} });
  assert.throws(
    () => store.initializeAndMigrate(),
    /项目配置文件读取或解析失败，已拒绝覆盖/,
  );
  assert.throws(
    () => store.createProject({ name: "不应覆盖" }),
    /项目配置文件读取或解析失败，已拒绝覆盖/,
  );
  assert.equal(fs.readFileSync(projectsPath, "utf8"), corruptRaw);
});

test("AgentRuntime - deleting a project during an active turn keeps detached projectId null on completion", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-delete-active-proj-"));
  let resolveRun;
  t.after(() => {
    resolveRun?.();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();
  let pendingCallbacks = null;

  const runtimeHandle = createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    ibManager: null,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: {
      checkAvailability() {
        return { available: true, path: "/usr/local/bin/agy" };
      },
      runPrompt(params) {
        pendingCallbacks = params;
        return new Promise((resolve) => {
          resolveRun = () => {
            params.onInit?.({ conversationId: "agy-conv-active-proj" });
            params.onComplete({
              text: "完成",
              thinking: null,
              usage: null,
              durationSeconds: 0.2,
              agyConversationId: "agy-conv-active-proj",
            });
            resolve({ runId: params.runId });
          };
        });
      },
      abortRun() {
        return false;
      },
    },
  });

  const mockEvent = { sender: { id: 1 } };
  const createdProj = await handlers.get("agent:createProject")(mockEvent, {
    name: "待删除运行中项目",
  });
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Inflight Project Chat",
    projectId: createdProj.id,
  });

  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "运行期间删除项目",
  });
  assert.ok(pendingCallbacks);

  const deleted = await handlers.get("agent:deleteProject")(mockEvent, {
    projectId: createdProj.id,
  });
  assert.equal(deleted, true);

  resolveRun();
  await new Promise((r) => setTimeout(r, 20));

  const convAfter = await handlers.get("agent:getConversation")(mockEvent, conversationId);
  assert.equal(convAfter.projectId, null);
  assert.equal(convAfter.activeRun, null);
  runtimeHandle.cleanup();
});

test("AgentRuntime - getConversation and inspectConversation expose live in-flight events and activeRun mid-run", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runtime-inflight-"));
  let releaseRun;
  t.after(() => {
    releaseRun?.();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const { createAgentRuntime } = require("../lib/agent-runtime");
  const handlers = new Map();

  const runtimeHandle = createAgentRuntime({
    app: { getPath: () => tempDir },
    ipcMain: {
      handle(channel, fn) {
        handlers.set(channel, fn);
      },
    },
    settingsStore: {
      readIntegrationSettings() {
        return { ai: { provider: "agy", profiles: {} } };
      },
      readIbSettings() {
        return {};
      },
    },
    ibManager: null,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: {
      checkAvailability() {
        return { available: true, path: "/usr/local/bin/agy" };
      },
      runPrompt(params) {
        params.onInit?.({ conversationId: "agy-conv-inflight" });
        params.onToolCall?.({
          callId: `${params.runId}_step_1`,
          stepIndex: 1,
          toolName: "run_command",
          args: { CommandLine: "uv run python -m data.short_term_options scan" },
        });
        params.onThinking?.({
          delta: "思考中",
          accumulated: "思考中",
          stepIndex: 2,
        });
        params.onToken?.({
          delta: "正在整理结果...",
          accumulated: "正在整理结果...",
          stepIndex: 2,
        });
        return new Promise((resolve) => {
          releaseRun = () => {
            params.onToolResult?.({
              callId: `${params.runId}_step_1`,
              stepIndex: 1,
              toolName: "run_command",
              output: "done",
              durationSeconds: 1.2,
              status: "success",
            });
            params.onComplete({
              runId: params.runId,
              text: "最终结论",
              thinking: "思考中",
              usage: null,
              durationSeconds: 1.5,
              agyConversationId: "agy-conv-inflight",
            });
            resolve({ runId: params.runId });
          };
        });
      },
      abortRun() {
        return false;
      },
    },
  });

  const mockEvent = { sender: { id: 1 } };
  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Inflight Nav Test",
  });
  const { runId } = await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "扫描标的",
    cli: "agy",
    model: "gemini-4-hydrogen",
    effort: "high",
  });

  const midConv = await handlers.get("agent:getConversation")(mockEvent, conversationId);
  assert.ok(midConv);
  assert.equal(midConv.activeRun?.runId, runId);
  assert.equal(midConv.activeRun?.status, "running");
  assert.equal(midConv.activeRun?.streamingText, "正在整理结果...");
  assert.equal(midConv.activeRun?.streamingThinking, "思考中");
  assert.equal(midConv.activeRun?.effort, "high");
  assert.ok(midConv.events.some((e) => e.type === "tool_call" && e.callId === `${runId}_step_1`));

  const midInspect = await handlers.get("agent:inspectConversation")(mockEvent, conversationId);
  assert.ok(midInspect);
  assert.ok(midInspect.toolCalls.some((c) => c.callId === `${runId}_step_1` && c.status === "pending"));

  releaseRun();
  await new Promise((r) => setTimeout(r, 20));

  const endConv = await handlers.get("agent:getConversation")(mockEvent, conversationId);
  assert.equal(endConv.activeRun, null);
  assert.ok(endConv.events.some((e) => e.type === "message" && e.role === "assistant" && e.content === "最终结论"));
  runtimeHandle.cleanup();
});
