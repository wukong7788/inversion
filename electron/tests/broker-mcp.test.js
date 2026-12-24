const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { createSettingsStore } = require("../lib/settings-store");
const { createBrokerMcpManager } = require("../lib/broker-mcp-manager");
const { getBrokerMcpConfig, listBrokerMcpConfigs } = require("../lib/broker-mcp-registry");
const {
  isAgentOrderReviewTool,
  isBrokerOrderTool,
  isPermittedMcpTool,
} = require("../lib/ib-mcp-policy");
const { resolveAuthScope } = require("../lib/ib-mcp-oauth");
const { createAgentRuntime } = require("../lib/agent-runtime");

function createMockApp(userDataDir) {
  return {
    getPath(name) {
      if (name === "userData") return userDataDir;
      throw new Error(`Unexpected path request: ${name}`);
    },
  };
}

function createMockSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(`enc:${text}`, "utf8"),
    decryptString: (buf) => {
      const raw = buf.toString("utf8");
      assert.ok(raw.startsWith("enc:"));
      return raw.slice(4);
    },
  };
}

test("broker-mcp-registry defines IBKR, Longbridge (.com + .cn preset), and Robinhood defaults", () => {
  const configs = listBrokerMcpConfigs();
  assert.deepEqual(
    configs.map((c) => c.id),
    ["ibkr", "longbridge", "robinhood"],
  );
  const lb = getBrokerMcpConfig("longbridge");
  assert.equal(lb.defaultEndpoint, "https://mcp.longbridge.com");
  assert.equal(lb.endpointPresets.length, 2);
  assert.equal(lb.endpointPresets[1].endpoint, "https://mcp.longbridge.cn");
  assert.equal(lb.orderPolicyMode, "broker_order_tools");

  const rh = getBrokerMcpConfig("robinhood");
  assert.equal(rh.defaultEndpoint, "https://agent.robinhood.com/mcp/trading");
  assert.equal(rh.orderPolicyMode, "broker_order_tools");
});

test("settings-store encrypts Longbridge & Robinhood OAuth tokens with 0600 and isolates per broker", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-store-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });

  assert.equal(store.readBrokerMcpSettings("longbridge").mcpEndpoint, "https://mcp.longbridge.com");
  assert.equal(
    store.readBrokerMcpSettings("robinhood").mcpEndpoint,
    "https://agent.robinhood.com/mcp/trading",
  );

  const savedLb = store.saveBrokerMcpSettings("longbridge", {
    mcpEndpoint: "https://mcp.longbridge.cn/",
  });
  assert.equal(savedLb.mcpEndpoint, "https://mcp.longbridge.cn");

  // Malformed or non-HTTPS remote URL falls back to previous valid endpoint
  const fallbackLb = store.saveBrokerMcpSettings("longbridge", {
    mcpEndpoint: "http://evil.example.com/mcp",
  });
  assert.equal(fallbackLb.mcpEndpoint, "https://mcp.longbridge.cn");

  const pubLb = await store.saveBrokerMcpAuth("longbridge", {
    endpoint: "https://mcp.longbridge.cn",
    clientId: "lb-client",
    accessToken: "lb-secret-access",
    refreshToken: "lb-secret-refresh",
    scope: "read trade",
  });
  assert.equal(pubLb.connected, true);
  assert.equal(pubLb.hasRefreshToken, true);
  assert.equal("accessToken" in pubLb, false);
  assert.equal("refreshToken" in pubLb, false);

  const rawAuthPath = path.join(tempDir, "broker-mcp-auth-longbridge.json");
  const mode = fs.statSync(rawAuthPath).mode & 0o777;
  assert.equal(mode, 0o600);
  const rawContent = fs.readFileSync(rawAuthPath, "utf8");
  assert.equal(rawContent.includes("lb-secret-access"), false);

  // Robinhood remains completely unauthenticated and isolated
  const pubRh = await store.publicBrokerMcpAuth("robinhood");
  assert.equal(pubRh.connected, false);

  await store.clearBrokerMcpAuth("longbridge");
  assert.equal((await store.publicBrokerMcpAuth("longbridge")).connected, false);
});

test("broker_order_tools policy permits broker order placement when allowOrders=true while blocking non-order mutations", () => {
  // Strictly read-only when allowOrders=false
  assert.equal(
    isPermittedMcpTool({ name: "get_quote" }, { allowOrders: false, policyMode: "broker_order_tools" }),
    true,
  );
  assert.equal(
    isPermittedMcpTool(
      { name: "place_equity_order" },
      { allowOrders: false, policyMode: "broker_order_tools" },
    ),
    false,
  );

  // Order & strategy tools permitted when allowOrders=true
  for (const name of [
    "submit_order",
    "place_equity_order",
    "place_option_order",
    "place_crypto_order",
    "replace_order",
    "cancel_order",
    "create_dca_plan",
    "create_grid_strategy",
  ]) {
    assert.equal(isBrokerOrderTool(name), true, `Expected order tool allowed: ${name}`);
    assert.equal(
      isPermittedMcpTool({ name }, { allowOrders: true, policyMode: "broker_order_tools" }),
      true,
    );
    assert.equal(isAgentOrderReviewTool(name, "broker_order_tools"), true);
  }

  // Non-order dangerous mutations & auth/config changes remain strictly blocked even when allowOrders=true
  for (const blocked of [
    "transfer_funds",
    "withdraw_cash",
    "deposit_funds",
    "wire_transfer",
    "close_account",
    "close_trading_account",
    "cancel_account",
    "delete_account",
    "reset_api_key",
    "liquidate_account",
    "modify_config",
    "submit_auth",
    "modify_account_settings",
  ]) {
    assert.equal(isBrokerOrderTool(blocked), false, `Expected blocked: ${blocked}`);
    assert.equal(
      isPermittedMcpTool(
        { name: blocked },
        { allowOrders: true, policyMode: "broker_order_tools" },
      ),
      false,
    );
  }
});

test("resolveAuthScope negotiates full supported scopes for Longbridge/Robinhood when defaultScope is empty", () => {
  assert.equal(resolveAuthScope(["quote", "trade", "account"], "", ""), "quote trade account");
  assert.equal(resolveAuthScope([], "", ""), "");
  // Preserves IBKR behavior when defaultScope is DEFAULT_AUTH_SCOPE
  assert.equal(resolveAuthScope(["broker.readonly", "broker.extra"], ""), "broker.readonly");
});

test("agent-tool-classifier classifies longbridge and robinhood MCP calls cleanly", async () => {
  const { classifyToolCall } = await import("../lib/agent-tool-classifier.mjs");
  assert.deepEqual(
    classifyToolCall({ skillId: "longbridge", actionId: "submit_order" }),
    {
      provider: "longbridge_mcp",
      displaySkillId: "longbridge",
      displayActionId: "submit_order",
    },
  );
  assert.deepEqual(
    classifyToolCall({ skillId: "robinhood", actionId: "place_equity_order" }),
    {
      provider: "robinhood_mcp",
      displaySkillId: "robinhood",
      displayActionId: "place_equity_order",
    },
  );
});

test("brokerMcpManager exposes Longbridge/Robinhood tools with order execution permitted on Agent turns", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-mgr-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });

  await store.saveBrokerMcpAuth("longbridge", {
    endpoint: "https://mcp.longbridge.com",
    clientId: "lb-1",
    tokenEndpoint: "https://mcp.longbridge.com/oauth/token",
    accessToken: "valid-lb-token",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });

  const mockFetch = async (_url, init = {}) => {
    const rpc = JSON.parse(String(init.body || "{}"));
    if (rpc.method === "initialize") {
      return new Response(
        JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26" } }),
        { status: 200, headers: { "Content-Type": "application/json", "Mcp-Session-Id": "lb-sess" } },
      );
    }
    if (rpc.method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }
    if (rpc.method === "tools/list") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: {
            tools: [
              { name: "get_quote", description: "Quote", annotations: { readOnlyHint: true } },
              { name: "submit_order", description: "Submit order" },
              { name: "transfer_funds", description: "Transfer funds" },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`Unexpected RPC method: ${rpc.method}`);
  };

  const manager = createBrokerMcpManager({
    settingsStore: store,
    fetchImpl: mockFetch,
    appendLog: () => {},
  });

  const readOnly = await manager.listTools("longbridge", { allowOrders: false });
  assert.equal(readOnly.ok, true);
  assert.deepEqual(
    readOnly.tools.map((t) => t.name),
    ["get_quote"],
  );

  const agentTurnTools = await manager.listTools("longbridge", {
    forceRefresh: true,
    allowOrders: true,
  });
  assert.equal(agentTurnTools.ok, true);
  assert.deepEqual(
    agentTurnTools.tools.map((t) => t.name),
    ["get_quote", "submit_order"],
  );
  assert.deepEqual(agentTurnTools.blockedTools, ["transfer_funds"]);

  const statusRes = await manager.testConnection("longbridge");
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.connection.connected, true);

  manager.cleanup();
});

test("AgentRuntime stages Longbridge & Robinhood MCP bridges for Agy and Codex turns", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-multi-broker-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  const handlers = new Map();
  const agyRuns = [];
  const stagedPluginConfigs = {};

  const mockBrokerMcpManager = {
    async getAuthStatus(brokerId) {
      return {
        connected: brokerId === "longbridge" || brokerId === "robinhood",
        expired: false,
        maskedAccountId: brokerId === "longbridge" ? "LB***123" : "RH***456",
      };
    },
    async listTools(brokerId) {
      return {
        ok: true,
        tools:
          brokerId === "longbridge"
            ? [{ name: "get_quote" }, { name: "submit_order" }]
            : [{ name: "get_positions" }, { name: "place_equity_order" }],
      };
    },
    async openMcpBridgeTurn(brokerId) {
      return {
        url: `http://127.0.0.1:54321/mcp/${brokerId}-secret`,
        release: () => {},
      };
    },
    stopMcpBridge() {
      return { stopped: true };
    },
  };

  const mockAgyRunner = {
    checkAvailability: () => ({ available: true, path: "/usr/local/bin/agy" }),
    getVersion: () => "1.0.0",
    readUpdaterStatus: () => null,
    cleanup: () => {},
    runPrompt(opts) {
      for (const addDir of opts.addDirs || []) {
        for (const srv of ["longbridge", "robinhood"]) {
          const cfgPath = path.join(addDir, ".agents", "plugins", srv, "mcp_config.json");
          if (fs.existsSync(cfgPath)) {
            stagedPluginConfigs[srv] = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
          }
        }
      }
      agyRuns.push(opts);
      setTimeout(() => {
        opts.onComplete({ text: "ok", thinking: "", durationSeconds: 0.1 });
      }, 5);
      return { abort: () => {} };
    },
  };

  const runtimeHandle = createAgentRuntime({
    app: createMockApp(tempDir),
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    settingsStore: store,
    brokerMcpManager: mockBrokerMcpManager,
    appendLog: () => {},
    getWindow: () => null,
    assertTrustedSender: () => {},
    projectRoot: path.resolve(__dirname, "../.."),
    agyRunner: mockAgyRunner,
  });

  const mockEvent = { sender: { id: 1 } };
  await handlers.get("agent:setConnector")(mockEvent, { id: "longbridgeMcp", enabled: true });
  await handlers.get("agent:setConnector")(mockEvent, { id: "robinhoodMcp", enabled: true });

  const connectors = await handlers.get("agent:getConnectors")(mockEvent);
  assert.equal(connectors.longbridgeMcp.enabled, true);
  assert.equal(connectors.robinhoodMcp.enabled, true);
  assert.equal(connectors.ibkrMcp.enabled, false);

  const { conversationId } = await handlers.get("agent:createConversation")(mockEvent, {
    title: "Multi Broker Test",
  });
  await handlers.get("agent:sendMessage")(mockEvent, {
    conversationId,
    message: "在长桥和 Robinhood 查一下持仓",
  });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(agyRuns.length, 1);
  assert.match(agyRuns[0].prompt, /\[Connected Tool Context: Longbridge MCP\]/);
  assert.match(agyRuns[0].prompt, /\[Connected Tool Context: Robinhood MCP\]/);
  assert.match(agyRuns[0].prompt, /submit_order/);
  assert.match(agyRuns[0].prompt, /place_equity_order/);
  assert.equal(
    stagedPluginConfigs.longbridge.mcpServers.longbridge.url,
    "http://127.0.0.1:54321/mcp/longbridge-secret",
  );
  assert.equal(
    stagedPluginConfigs.robinhood.mcpServers.robinhood.url,
    "http://127.0.0.1:54321/mcp/robinhood-secret",
  );

  runtimeHandle.cleanup();
});

test("OAuth metadata discovery supports RFC 8414 path insertion for Robinhood (authorization_servers with path)", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "robinhood-oauth-discovery-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  const requestedUrls = [];
  const { createIbMcpClient } = require("../lib/ib-mcp-client");
  const client = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    retryDelayMs: 5,
    providerId: "robinhood",
    providerLabel: "Robinhood",
    defaultEndpoint: "https://agent.robinhood.com/mcp/trading",
    defaultScope: "",
    policyMode: "broker_order_tools",
    readAuth: () => store.readBrokerMcpAuth("robinhood"),
    saveAuth: (payload) => store.saveBrokerMcpAuth("robinhood", payload),
    clearAuth: () => store.clearBrokerMcpAuth("robinhood"),
    publicAuth: () => store.publicBrokerMcpAuth("robinhood"),
    fetchImpl: async (url) => {
      const target = String(url);
      requestedUrls.push(target);
      if (target === "https://agent.robinhood.com/mcp/trading/.well-known/oauth-protected-resource") {
        return new Response("Not Found", { status: 404 });
      }
      if (target === "https://agent.robinhood.com/mcp/trading") {
        return new Response("Method Not Allowed", { status: 405 });
      }
      if (target === "https://agent.robinhood.com/.well-known/oauth-protected-resource") {
        return new Response(
          JSON.stringify({
            resource: "https://agent.robinhood.com/mcp/trading",
            authorization_servers: ["https://agent.robinhood.com/mcp/trading"],
            scopes_supported: ["internal"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target === "https://agent.robinhood.com/.well-known/oauth-authorization-server/mcp/trading") {
        return new Response(
          JSON.stringify({
            issuer: "https://agent.robinhood.com/mcp/trading",
            authorization_endpoint: "https://robinhood.com/oauth",
            token_endpoint: "https://api.robinhood.com/oauth2/token/",
            registration_endpoint: "https://agent.robinhood.com/oauth/trading/register",
            scopes_supported: ["internal"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${target}`);
    },
  });

  const meta = await client.discoverOAuthMetadata("https://agent.robinhood.com/mcp/trading");
  assert.equal(meta.authorizationEndpoint, "https://robinhood.com/oauth");
  assert.equal(meta.tokenEndpoint, "https://api.robinhood.com/oauth2/token/");
  assert.equal(meta.registrationEndpoint, "https://agent.robinhood.com/oauth/trading/register");
  assert.deepEqual(meta.scopesSupported, ["internal"]);
  assert.ok(
    requestedUrls.includes(
      "https://agent.robinhood.com/.well-known/oauth-authorization-server/mcp/trading",
    ),
  );
  assert.equal(
    requestedUrls.includes(
      "https://agent.robinhood.com/mcp/trading/.well-known/oauth-authorization-server",
    ),
    false,
  );
});

test("testConnection only invokes read-only account tools and ignores mutating account tools", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-ro-diag-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  await store.saveBrokerMcpAuth("robinhood", {
    endpoint: "https://agent.robinhood.com/mcp/trading",
    clientId: "rh-1",
    tokenEndpoint: "https://api.robinhood.com/oauth2/token/",
    accessToken: "valid-rh-token",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });

  const calledTools = [];
  const manager = createBrokerMcpManager({
    settingsStore: store,
    appendLog: () => {},
    fetchImpl: async (_url, init = {}) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      if (rpc.method === "initialize") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26" } }),
          { status: 200, headers: { "Content-Type": "application/json", "Mcp-Session-Id": "rh-s" } },
        );
      }
      if (rpc.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (rpc.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                { name: "close_account", description: "Close account" },
                { name: "reset_account", description: "Reset account" },
                { name: "get_accounts", description: "Get accounts", annotations: { readOnlyHint: true } },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        calledTools.push(rpc.params.name);
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: { content: [{ type: "text", text: JSON.stringify({ accounts: ["RH123456"] }) }] },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected RPC: ${rpc.method}`);
    },
  });

  const status = await manager.testConnection("robinhood");
  assert.equal(status.ok, true);
  assert.deepEqual(calledTools, ["get_accounts"]);
  manager.cleanup();
});

test("disconnect invalidates in-flight refresh_token so cleared auth cannot be resurrected", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-refresh-race-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  await store.saveBrokerMcpAuth("longbridge", {
    endpoint: "https://mcp.longbridge.com",
    clientId: "lb-1",
    tokenEndpoint: "https://mcp.longbridge.com/oauth2/token",
    accessToken: "expiring-token",
    refreshToken: "refresh-token-1",
    expiresAt: new Date(Date.now() - 10_000).toISOString(),
  });

  let releaseRefreshResponse;
  let resolveRefreshStarted;
  const refreshStarted = new Promise((resolve) => {
    resolveRefreshStarted = resolve;
  });
  const { createIbMcpOAuth } = require("../lib/ib-mcp-oauth");
  const { createFetchWithTimeout } = require("../lib/ib-mcp-normalize");
  const oauth = createIbMcpOAuth({
    settingsStore: store,
    openExternal: async () => {},
    fetchWithTimeout: createFetchWithTimeout(async (url) => {
      if (String(url).includes("/oauth2/token")) {
        resolveRefreshStarted();
        return await new Promise((res) => {
          releaseRefreshResponse = res;
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }),
    providerId: "longbridge",
    providerLabel: "Longbridge",
    defaultEndpoint: "https://mcp.longbridge.com",
    defaultScope: "",
    readAuth: () => store.readBrokerMcpAuth("longbridge"),
    saveAuth: (p) => store.saveBrokerMcpAuth("longbridge", p),
    clearAuth: () => store.clearBrokerMcpAuth("longbridge"),
  });

  const refreshPromise = oauth.getValidAccessToken("https://mcp.longbridge.com", 20);
  await refreshStarted;
  await oauth.disconnect();
  releaseRefreshResponse(
    new Response(JSON.stringify({ access_token: "zombie-token", expires_in: 3600 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  await assert.rejects(refreshPromise, /重新|未授权|状态已变更/);
  assert.equal(await store.readBrokerMcpAuth("longbridge"), null);
});

test("discoverOAuthMetadata blocks loopback HTTP URLs returned by remote HTTPS endpoints (SSRF)", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-ssrf-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  const { createIbMcpClient } = require("../lib/ib-mcp-client");
  const client = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    retryDelayMs: 5,
    providerId: "longbridge",
    providerLabel: "Longbridge",
    defaultEndpoint: "https://mcp.longbridge.com",
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          authorization_servers: ["http://127.0.0.1:9999"],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });

  await assert.rejects(
    client.discoverOAuthMetadata("https://mcp.longbridge.com"),
    /HTTPS is required|loopback/i,
  );
});

test("publicBrokerMcpAuth marks endpointMismatch and connected=false when endpoint changes", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-endpoint-mismatch-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  await store.saveBrokerMcpAuth("longbridge", {
    endpoint: "https://mcp.longbridge.com",
    clientId: "lb-1",
    tokenEndpoint: "https://mcp.longbridge.com/oauth2/token",
    accessToken: "valid-token",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const manager = createBrokerMcpManager({ settingsStore: store, appendLog: () => {} });
  assert.equal((await manager.getAuthStatus("longbridge")).connected, true);

  manager.saveSettings("longbridge", { mcpEndpoint: "https://mcp.longbridge.cn" });
  const after = await manager.getAuthStatus("longbridge");
  assert.equal(after.connected, false);
  assert.equal(after.endpointMismatch, true);
  assert.equal(after.endpoint, "https://mcp.longbridge.cn");
});

test("prepareBrokerMcpTurns isolates sibling failures and clearBrokerMcpBridgeWorkspace only releases target broker", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "broker-mcp-partial-bridge-"));
  const store = createSettingsStore({
    app: createMockApp(tempDir),
    safeStorage: createMockSafeStorage(),
    appendLog: () => {},
  });
  const released = [];
  const { createIbkrMcpBridgeWorkspace } = require("../lib/agent-mcp-context");
  const ws = createIbkrMcpBridgeWorkspace({
    mcpBridgeRootDir: tempDir,
    settingsStore: store,
    ibManager: {
      async getMcpAuthStatus() {
        return { connected: true };
      },
      async openMcpBridgeTurn() {
        return {
          url: "http://127.0.0.1:50001/mcp/ib",
          release: () => released.push("ibkr"),
        };
      },
    },
    brokerMcpManager: {
      async getAuthStatus() {
        return { connected: true };
      },
      async openMcpBridgeTurn(brokerId) {
        if (brokerId === "robinhood") throw new Error("RH bridge failed");
        return {
          url: "http://127.0.0.1:50002/mcp/lb",
          release: () => released.push("longbridge"),
        };
      },
    },
    appendLog: () => {},
  });

  // One broker fails while the other two succeed cleanly
  const turn = await ws.prepareBrokerMcpTurns({
    enabledMap: { ibkrMcp: true, longbridgeMcp: true, robinhoodMcp: true },
    cli: "codex",
    stageOrder: true,
  });
  assert.equal(turn.mcpServers.length, 2);
  assert.deepEqual(released, []);

  // Releasing only robinhood must NOT kill ibkr + longbridge turn
  ws.clearBrokerMcpBridgeWorkspace("robinhood");
  assert.equal(turn.isActive(), true);
  assert.deepEqual(released, []);

  // Releasing longbridge releases the turn containing longbridge
  ws.clearBrokerMcpBridgeWorkspace("longbridge");
  assert.equal(turn.isActive(), false);
  assert.deepEqual(released, ["ibkr", "longbridge"]);
});


