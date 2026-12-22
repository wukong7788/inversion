const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createSettingsStore } = require("../lib/settings-store");
const { createIbManager } = require("../lib/ib-manager");
const {
  categorizeMcpTool,
  createIbMcpClient,
  isOrderPlacementTool,
  isPermittedMcpTool,
  isReadOnlyMcpTool,
} = require("../lib/ib-mcp-client");
const { resolveAuthScope, MIN_OAUTH_HTTP_TIMEOUT_SEC } = require("../lib/ib-mcp-oauth");
const { createFetchWithTimeout, resolveRemoteHttpTimeoutSec } = require("../lib/ib-mcp-normalize");

function createFakeSafeStorage() {
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => Buffer.from(`enc:${text}`, "utf8"),
    decryptStringAsync: async (buf) => {
      const str = buf.toString("utf8");
      if (!str.startsWith("enc:")) throw new Error("Invalid encrypted payload");
      return { result: str.slice(4), shouldReEncrypt: false };
    },
  };
}

test("IB settings store - defaults and dual-mode switching preserve gateway fields", (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-settings-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });

  const initial = store.readIbSettings();
  assert.equal(initial.provider, "gateway");
  assert.equal(initial.environment, "paper");
  assert.equal(initial.port, 4002);
  assert.equal(initial.mcpEndpoint, "https://api.ibkr.com/v1/api/mcp-public");

  const customGateway = store.saveIbSettings({
    environment: "live",
    host: "127.0.0.1",
    port: 4001,
    clientId: 22,
  });
  assert.equal(customGateway.provider, "gateway");
  assert.equal(customGateway.port, 4001);
  assert.equal(customGateway.clientId, 22);

  const switchedToMcp = store.saveIbSettings({
    provider: "mcp",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(switchedToMcp.provider, "mcp");
  assert.equal(switchedToMcp.mcpEndpoint, "https://api.ibkr.com/v1/api/mcp-public");
  assert.equal(switchedToMcp.environment, "live");
  assert.equal(switchedToMcp.port, 4001);
  assert.equal(switchedToMcp.clientId, 22);

  const invalidProvider = store.saveIbSettings({
    provider: "invalid_mode",
    mcpEndpoint: "https://evil.example/../../bad",
  });
  assert.equal(invalidProvider.provider, "mcp");
  assert.equal(invalidProvider.mcpEndpoint, "https://evil.example/../../bad");

  const unsafeEndpoint = store.saveIbSettings({
    mcpEndpoint: "http://remote.example.com/mcp",
  });
  assert.equal(unsafeEndpoint.mcpEndpoint, "https://evil.example/../../bad");

  const switchedBack = store.saveIbSettings({ provider: "gateway" });
  assert.equal(switchedBack.provider, "gateway");
  assert.equal(switchedBack.port, 4001);
  assert.equal(switchedBack.clientId, 22);
});

test("IB settings store - MCP OAuth tokens are encrypted at rest and never exposed publicly", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-auth-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });

  assert.equal((await store.publicIbMcpAuth()).connected, false);

  const pub = await store.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-123",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maskedAccountId: "U1***567",
    accessToken: "secret-access-token",
    refreshToken: "secret-refresh-token",
  });

  assert.equal(pub.connected, true);
  assert.equal(pub.maskedAccountId, "U1***567");
  assert.equal("accessToken" in pub, false);
  assert.equal("refreshToken" in pub, false);

  const diskRaw = fs.readFileSync(path.join(tempDir, "ib-mcp-auth.json"), "utf8");
  assert.equal(diskRaw.includes("secret-access-token"), false);
  assert.equal(diskRaw.includes("secret-refresh-token"), false);
  assert.ok(diskRaw.includes("accessTokenEncrypted"));

  const decrypted = await store.readIbMcpAuth();
  assert.equal(decrypted.accessToken, "secret-access-token");
  assert.equal(decrypted.refreshToken, "secret-refresh-token");

  const cleared = await store.clearIbMcpAuth();
  assert.equal(cleared.connected, false);
  assert.equal(await store.readIbMcpAuth(), null);
});

test("IB manager - mcp mode reports authRequired when unauthenticated", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-manager-mcp-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });

  const manager = createIbManager({
    projectRoot: path.resolve(__dirname, "../.."),
    runtime: {
      bundledPythonPath: () => "/nonexistent/python",
      dataDir: () => "/tmp",
      configPath: () => "/tmp/config.json",
    },
    settingsStore: store,
    appendLog: () => {},
  });

  const result = await manager.run("status", {
    provider: "mcp",
    environment: "paper",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });

  assert.equal(result.ok, false);
  assert.equal(result.provider, "mcp");
  assert.equal(result.authRequired, true);
  assert.equal(result.connection?.connected, false);
});

test("IB MCP client - full PKCE OAuth flow, status, snapshot normalization, and disconnect", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-flow-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });

  let revokedCalled = false;
  let capturedChallenge = "";
  let capturedVerifier = "";

  const mockFetch = async (url, init = {}) => {
    if (init?.signal?.aborted) {
      throw init.signal.reason || new Error("Request aborted");
    }
    const target = String(url);
    if (target === "https://api.ibkr.com/v1/api/mcp-public" && (!init.method || init.method === "GET")) {
      return new Response("", {
        status: 401,
        headers: {
          "www-authenticate":
            'Bearer resource_metadata="https://api.ibkr.com/v1/api/mcp-public/.well-known/oauth-protected-resource"',
        },
      });
    }
    if (target.endsWith("/.well-known/oauth-protected-resource")) {
      return new Response(
        JSON.stringify({
          resource: "https://api.ibkr.com/v1/api/mcp-public",
          authorization_servers: ["https://api.ibkr.com"],
          scopes_supported: ["mcp.read", "mcp.write"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (target === "https://api.ibkr.com/.well-known/oauth-authorization-server") {
      return new Response(
        JSON.stringify({
          issuer: "https://api.ibkr.com",
          authorization_endpoint: "https://api.ibkr.com/oauth2/authorize",
          token_endpoint: "https://api.ibkr.com/oauth2/api/v1/token",
          revocation_endpoint: "https://api.ibkr.com/oauth2/api/v1/token/revoke",
          registration_endpoint: "https://api.ibkr.com/oauth2/register",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (target === "https://api.ibkr.com/oauth2/register") {
      return new Response(JSON.stringify({ client_id: "registered-client-01" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (target === "https://api.ibkr.com/oauth2/api/v1/token") {
      const params = new URLSearchParams(init.body);
      capturedVerifier = params.get("code_verifier") || "";
      assert.equal(params.get("client_id"), "registered-client-01");
      assert.equal(params.get("code"), "auth-code-999");
      assert.equal(params.get("resource"), null);
      return new Response(
        JSON.stringify({
          access_token: "mcp-access-abc",
          refresh_token: "mcp-refresh-xyz",
          expires_in: 3600,
          scope: "mcp.read mcp.write",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (target === "https://api.ibkr.com/oauth2/api/v1/token/revoke") {
      revokedCalled = true;
      return new Response("", { status: 200 });
    }
    if (target === "https://api.ibkr.com/v1/api/mcp-public" && init.method === "POST") {
      assert.equal(init.headers.Authorization, "Bearer mcp-access-abc");
      const rpc = JSON.parse(init.body);
      if (rpc.method === "initialize") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26" } }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "mcp-session-id": "sess-1",
            },
          },
        );
      }
      if (rpc.method === "notifications/initialized") {
        return new Response("", { status: 202 });
      }
      if (rpc.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                { name: "get_accounts", description: "List accounts", inputSchema: { properties: {} } },
                {
                  name: "get_account_summary",
                  description: "Account summary",
                  inputSchema: { properties: { accountId: { type: "string" } } },
                },
                {
                  name: "get_positions",
                  description: "Portfolio positions",
                  inputSchema: { properties: { accountId: { type: "string" } } },
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        const { name, arguments: args } = rpc.params;
        if (name === "get_accounts") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: { content: [{ type: "text", text: JSON.stringify(["U1234567"]) }] },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (name === "get_account_summary") {
          assert.equal(args.accountId, "U1234567");
          return new Response(
            `event: message\ndata: ${JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      netLiquidation: "100000.00",
                      totalCashValue: "25000.00",
                      availableFunds: "40000.00",
                      buyingPower: "160000.00",
                      grossPositionValue: "75000.00",
                      excessLiquidity: "45000.00",
                      currency: "USD",
                    }),
                  },
                ],
              },
            })}\n\n`,
            { status: 200, headers: { "content-type": "text/event-stream" } },
          );
        }
        if (name === "get_positions") {
          assert.equal(args.accountId, "U1234567");
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify([
                      {
                        symbol: "NVDA",
                        secType: "STK",
                        currency: "USD",
                        exchange: "NASDAQ",
                        position: "100",
                        avgCost: "120.50",
                        mktPrice: "150.00",
                        mktValue: "15000.00",
                        unrealizedPnL: "2950.00",
                        realizedPnL: "0.00",
                      },
                    ]),
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
      }
    }
    throw new Error(`Unexpected fetch: ${target}`);
  };

  let dispatchCallback = null;
  const client = createIbMcpClient({
    settingsStore: store,
    fetchImpl: mockFetch,
    createHttpServer: (handler) => {
      dispatchCallback = handler;
      return {
        on() {},
        listen(_port, _host, onListening) {
          queueMicrotask(onListening);
        },
        address() {
          return { port: 49152 };
        },
        close() {},
      };
    },
    openExternal: async (authUrl) => {
      const parsed = new URL(authUrl);
      capturedChallenge = parsed.searchParams.get("code_challenge") || "";
      assert.equal(parsed.searchParams.get("scope"), "mcp.read mcp.write");
      const redirectUri = parsed.searchParams.get("redirect_uri");
      assert.equal(redirectUri, "http://127.0.0.1:49152/callback");
      const state = parsed.searchParams.get("state");
      let statusCode = 0;
      let htmlBody = "";
      dispatchCallback(
        { url: `/callback?code=auth-code-999&state=${encodeURIComponent(state)}` },
        {
          writeHead(code) {
            statusCode = code;
          },
          end(body) {
            htmlBody = body;
          },
        },
      );
      assert.equal(statusCode, 200);
      assert.ok(htmlBody.includes("IBKR MCP 授权成功"));
    },
  });

  const authRes = await client.authorize({ mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public" });
  assert.equal(authRes.ok, true, `authorize failed: ${authRes.error}`);
  assert.equal(authRes.auth.connected, true);
  assert.ok(capturedChallenge);
  assert.ok(capturedVerifier);

  const statusRes = await client.run("status", {
    environment: "live",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.connection.connected, true);
  assert.equal(statusRes.connection.accountId, "U1***567");

  const snapRes = await client.run("snapshot", {
    environment: "live",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(snapRes.ok, true);
  assert.equal(snapRes.account.netLiquidation, "100000.00");
  assert.equal(snapRes.positions.length, 1);
  assert.equal(snapRes.positions[0].symbol, "NVDA");
  assert.equal(snapRes.positions[0].weight, "0.1500");

  const discRes = await client.disconnect();
  assert.equal(discRes.ok, true);
  assert.equal(discRes.auth.connected, false);
  assert.equal(revokedCalled, true);
});

test("IB MCP client - handles IBKR amount/ledger schemas, acctId/pageId args, and never zeros missing summary", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-schema-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await store.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "cid",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    accessToken: "tok",
    refreshToken: "ref",
  });

  const client = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    fetchImpl: async (_url, init = {}) => {
      const rpc = JSON.parse(init.body);
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s2" },
        });
      }
      if (rpc.method === "notifications/initialized") {
        return new Response("", { status: 202 });
      }
      if (rpc.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                { name: "portfolio_accounts", description: "Get portfolio accounts", inputSchema: { properties: {} } },
                {
                  name: "portfolio_summary",
                  description: "Get account summary",
                  inputSchema: { properties: { acctId: { type: "string" } } },
                },
                {
                  name: "portfolio_positions",
                  description: "Get positions",
                  inputSchema: { properties: { acctId: { type: "string" }, pageId: { type: "integer" } } },
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        const { name, arguments: args } = rpc.params;
        if (name === "portfolio_accounts") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: { content: [{ type: "text", text: JSON.stringify([{ id: "U9876543" }]) }] },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (name === "portfolio_summary") {
          assert.equal(args.acctId, "U9876543");
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      netliquidation: { amount: 250000.5, currency: "USD" },
                      totalcashvalue: { amount: 50000.25, currency: "USD" },
                      availablefunds: { amount: 80000, currency: "USD" },
                      buyingpower: { amount: 320000, currency: "USD" },
                      grosspositionvalue: { amount: 200000.25, currency: "USD" },
                      excessliquidity: { amount: 85000, currency: "USD" },
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (name === "portfolio_positions") {
          assert.equal(args.acctId, "U9876543");
          assert.equal(args.pageId, 0);
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: { content: [{ type: "text", text: JSON.stringify([]) }] },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
      }
      throw new Error(`Unexpected RPC: ${rpc.method}`);
    },
  });

  const snap = await client.run("snapshot", {
    environment: "live",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(snap.ok, true);
  assert.equal(snap.connection.accountId, "U9***543");
  assert.equal(snap.account.netLiquidation, "250000.5");
  assert.equal(snap.account.totalCashValue, "50000.25");
  assert.equal(snap.account.buyingPower, "320000");
});

test("IB MCP client - skips PA tools, merges partial ledger/summary, and unpacks nested positions", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-merge-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const settingsStore = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await settingsStore.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-3",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    accessToken: "valid-token-3",
    refreshToken: "refresh-token-3",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });

  const calledTools = [];
  const client = createIbMcpClient({
    settingsStore,
    openExternal: async () => {},
    fetchImpl: async (_url, init = {}) => {
      const rpc = JSON.parse(init.body);
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "sess-3" },
        });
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
                { name: "get_brokerage_accounts", inputSchema: { properties: {} } },
                {
                  name: "get_pa_allocation",
                  description: "Portfolio analyst allocation breakdown",
                  inputSchema: {
                    required: ["accountId", "type"],
                    properties: { accountId: { type: "string" }, type: { type: "string" } },
                  },
                },
                {
                  name: "get_account_ledger",
                  inputSchema: { properties: { acctId: { type: "string" } } },
                },
                {
                  name: "get_account_summary",
                  inputSchema: { properties: { acctId: { type: "string" } } },
                },
                {
                  name: "get_account_positions",
                  inputSchema: { properties: { acctId: { type: "string" }, pageId: { type: "integer" } } },
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        const { name, arguments: args } = rpc.params;
        calledTools.push(name);
        if (name === "get_pa_allocation") {
          throw new Error("Should not call get_pa_allocation");
        }
        if (name === "get_brokerage_accounts") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [{ type: "text", text: JSON.stringify({ selectedAccount: "U7654321" }) }],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (name === "get_account_ledger") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      BASE: { netliquidationvalue: 220890.12, cashbalance: 528.51, currency: "BASE" },
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (name === "get_account_summary") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      availablefunds: { amount: 11200.5, currency: "USD" },
                      buyingpower: { amount: 44800, currency: "USD" },
                      grosspositionvalue: { amount: 220361.61, currency: "USD" },
                      excessliquidity: { amount: 15000, currency: "USD" },
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (name === "get_account_positions") {
          assert.equal(args.acctId, "U7654321");
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      U7654321: [
                        {
                          contract: { symbol: "QQQ", secType: "STK", currency: "USD", exchange: "NASDAQ" },
                          position: 100,
                          mktPrice: 500,
                          mktValue: "50,000.00",
                          avgCost: 480,
                          unrealizedPnl: "-250.5",
                        },
                      ],
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
      }
      throw new Error(`Unexpected RPC: ${rpc.method}`);
    },
  });

  const snap = await client.run("snapshot", {
    environment: "live",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(snap.ok, true);
  assert.equal(calledTools.includes("get_pa_allocation"), false);
  assert.equal(snap.warnings, undefined);
  assert.equal(snap.connection.accountId, "U7***321");
  assert.equal(snap.account.netLiquidation, "220890.12");
  assert.equal(snap.account.totalCashValue, "528.51");
  assert.equal(snap.account.availableFunds, "11200.5");
  assert.equal(snap.account.buyingPower, "44800");
  assert.equal(snap.account.grossPositionValue, "220361.61");
  assert.equal(snap.account.excessLiquidity, "15000");
  assert.equal(snap.account.currency, "BASE");
  assert.equal(snap.positions.length, 1);
  assert.equal(snap.positions[0].symbol, "QQQ");
  assert.equal(snap.positions[0].marketValue, "50000.00");
});

test("IB MCP client - supports snake_case contract_desc and warns when normalized positions are empty", async (t) => {
  const { normalizePositionRow } = require("../lib/ib-mcp-client");
  const norm = normalizePositionRow(
    {
      instrument: { contract_desc: "MSFT", currency: "USD", exch: "NASDAQ" },
      qty: "10",
      avgCost: 0,
      avgPrice: 262.24,
      market_value: "4,200.50",
    },
    100000,
  );
  assert.equal(norm.symbol, "MSFT");
  assert.equal(norm.exchange, "NASDAQ");
  assert.equal(norm.averageCost, "262.24");
  assert.equal(norm.realizedPnl, "--");
  assert.equal(norm.marketValue, "4200.50");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-empty-pos-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const settingsStore = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await settingsStore.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-4",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    accessToken: "valid-token-4",
    refreshToken: "refresh-token-4",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });

  const client = createIbMcpClient({
    settingsStore,
    openExternal: async () => {},
    fetchImpl: async (_url, init = {}) => {
      const rpc = JSON.parse(init.body);
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "sess-4" },
        });
      }
      if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (rpc.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                { name: "get_account_summary", inputSchema: { properties: {} } },
                { name: "get_account_positions", inputSchema: { properties: { acctId: { type: "string" } } } },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        if (rpc.params.name === "get_account_summary") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      netLiquidation: 100000,
                      totalCashValue: 10000,
                      availableFunds: 50000,
                      buyingPower: 200000,
                      grossPositionValue: 90000,
                      excessLiquidity: 40000,
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ positions: [{ marketValue: 90000 }] }) }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected RPC: ${rpc.method}`);
    },
  });

  const snap = await client.run("snapshot", {
    environment: "live",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(snap.ok, true);
  assert.equal(snap.positions.length, 0);
  assert.ok(snap.warnings?.some((w) => w.includes("droppedSampleKeys(marketValue)")));
});

test("createIbMcpClient single-flights concurrent refresh_token calls and retries without resource on invalid_request", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-refresh-lock-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const settingsStore = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await settingsStore.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-refresh",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    accessToken: "expired-token",
    refreshToken: "initial-refresh-token",
    expiresAt: new Date(Date.now() - 10_000).toISOString(),
  });

  const tokenCalls = [];
  const bearerTokensSeen = [];
  const client = createIbMcpClient({
    settingsStore,
    openExternal: async () => {},
    fetchImpl: async (url, init = {}) => {
      if (url === "https://api.ibkr.com/oauth2/api/v1/token") {
        const params = new URLSearchParams(String(init.body || ""));
        tokenCalls.push(Object.fromEntries(params.entries()));
        if (params.get("resource")) {
          return new Response(
            JSON.stringify({
              error: "invalid_request",
              error_description: "resource parameter not allowed on refresh_token",
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: "fresh-access-token",
            refresh_token: "rotated-refresh-token",
            expires_in: 3600,
            scope: "mcp.read",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      bearerTokensSeen.push(init.headers?.Authorization || "");
      const rpc = JSON.parse(init.body);
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "sess-refreshed" },
        });
      }
      if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (rpc.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [{ name: "get_account_summary", inputSchema: { properties: {} } }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ netLiquidation: 12345 }) }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected RPC: ${rpc.method}`);
    },
  });

  const [snapA, snapB] = await Promise.all([
    client.run("snapshot", {
      environment: "live",
      mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    }),
    client.run("snapshot", {
      environment: "live",
      mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    }),
  ]);

  assert.equal(snapA.ok, true);
  assert.equal(snapB.ok, true);
  assert.equal(tokenCalls.length, 2);
  assert.equal(tokenCalls[0].resource, "https://api.ibkr.com/v1/api/mcp-public");
  assert.equal(tokenCalls[1].resource, undefined);
  assert.ok(bearerTokensSeen.every((authHeader) => authHeader === "Bearer fresh-access-token"));
  assert.equal((await settingsStore.readIbMcpAuth())?.refreshToken, "rotated-refresh-token");
});

test("createIbMcpClient surfaces OAuth 400 error_description and clears stale auth on invalid_grant", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-refresh-400-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const logs = [];
  const settingsStore = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: (line) => logs.push(line),
  });
  await settingsStore.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-expired",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    accessToken: "expired-token",
    refreshToken: "dead-refresh-token",
    expiresAt: new Date(Date.now() - 10_000).toISOString(),
  });

  let refreshAttempts = 0;
  const client = createIbMcpClient({
    settingsStore,
    openExternal: async () => {},
    appendLog: (line) => logs.push(line),
    fetchImpl: async (url) => {
      assert.equal(url, "https://api.ibkr.com/oauth2/api/v1/token");
      refreshAttempts += 1;
      return new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description: "Refresh token expired or revoked",
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      );
    },
  });

  const snap = await client.run("snapshot", {
    environment: "live",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });

  assert.equal(refreshAttempts, 1);
  assert.equal(snap.ok, false);
  assert.equal(snap.authRequired, true);
  assert.match(snap.error, /400: invalid_grant: Refresh token expired or revoked/);
  assert.equal(await settingsStore.readIbMcpAuth(), null);
  assert.equal((await client.getAuthStatus()).connected, false);
  assert.ok(logs.some((line) => line.includes("invalid_grant: Refresh token expired or revoked")));
});

test("createIbMcpClient isolates tokens per endpoint, enforces Account Allowlist, and parses connection host/port", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-security-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const settingsStore = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await settingsStore.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-sec",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    accessToken: "token-for-prod",
    refreshToken: "refresh-for-prod",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });

  const requestedUrls = [];
  const client = createIbMcpClient({
    settingsStore,
    openExternal: async () => {},
    fetchImpl: async (url, init = {}) => {
      requestedUrls.push(String(url));
      const rpc = JSON.parse(init.body);
      if (rpc.method === "initialize") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "sess-sec" },
        });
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
              tools: [{ name: "get_accounts", inputSchema: { properties: {} } }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.method === "tools/call") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: { content: [{ type: "text", text: JSON.stringify({ accounts: ["U9999999"] }) }] },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected RPC method: ${rpc.method}`);
    },
  });

  // 1. Different endpoint must NOT receive stored Bearer token
  const crossEndpoint = await client.run("status", {
    environment: "paper",
    mcpEndpoint: "https://custom-mcp.example.com/v1/mcp",
  });
  assert.equal(crossEndpoint.ok, false);
  assert.equal(crossEndpoint.authRequired, true);
  assert.equal(crossEndpoint.connection.host, "custom-mcp.example.com");
  assert.equal(crossEndpoint.connection.port, 443);
  assert.equal(requestedUrls.length, 0);

  // 2. Allowlist mismatch must fail closed on status
  const allowlistRejected = await client.run("status", {
    environment: "paper",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    accountAllowlist: "U1234567",
  });
  assert.equal(allowlistRejected.ok, false);
  assert.match(allowlistRejected.error, /Allowlist/);
  assert.equal(allowlistRejected.connection.host, "api.ibkr.com");
  assert.equal(allowlistRejected.connection.port, 443);

  // 3. Matching allowlist succeeds with clean hostname + port
  const allowlistMatched = await client.run("status", {
    environment: "paper",
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    accountAllowlist: "U9999999",
  });
  assert.equal(allowlistMatched.ok, true);
  assert.equal(allowlistMatched.connection.host, "api.ibkr.com");
  assert.equal(allowlistMatched.connection.port, 443);
  assert.equal(allowlistMatched.connection.accountId, "U9***999");
});

test("IB MCP read-only tool policy blocks mutating/order tools and allows market/historical/options reads", () => {
  assert.equal(isReadOnlyMcpTool({ name: "get_market_data" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "get_historical_data" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "search_contracts" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "get_secdef_info" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "get_option_chain" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "get_scanner_results" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "get_live_orders" }), true);
  assert.equal(isReadOnlyMcpTool({ name: "get_trades" }), true);

  assert.equal(isReadOnlyMcpTool({ name: "place_order" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "submit_order" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "cancel_order" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "modify_order" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "whatif_order" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "preview_order" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "trade_equity" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "close_position" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "transfer_funds" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "createAlert" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "deleteAlert" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "closePosition" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "setAccount" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "updateWatchlist" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "suppressReply" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "whatIfOrder" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "getPlaceOrder" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "exercise_option" }), false);
  assert.equal(isReadOnlyMcpTool({ name: "custom_action" }), false);
  assert.equal(
    isReadOnlyMcpTool({ name: "ibkr_snapshot", annotations: { readOnlyHint: true } }),
    true,
  );
  assert.equal(
    isReadOnlyMcpTool({ name: "get_quote", annotations: { readOnlyHint: false } }),
    false,
  );
  assert.equal(
    isReadOnlyMcpTool({ name: "get_quote", annotations: { destructiveHint: true } }),
    false,
  );

  assert.equal(categorizeMcpTool("get_market_data", "Live NBBO quote"), "market_data");
  assert.equal(categorizeMcpTool("get_historical_data", "OHLCV bars"), "historical");
  assert.equal(categorizeMcpTool("get_secdef_info", "Option strikes & expirations"), "options_contracts");
  assert.equal(categorizeMcpTool("get_scanner_results", "Top gainers"), "scanner");
  assert.equal(categorizeMcpTool("get_account_summary", "Balances"), "account");
});

test("IB MCP order tool policy allows order execution tools when enabled while blocking dangerous operations", () => {
  // Order placement tool identification
  assert.equal(isOrderPlacementTool({ name: "submit_order" }), true);
  assert.equal(isOrderPlacementTool({ name: "place_order" }), true);
  assert.equal(isOrderPlacementTool({ name: "preview_order" }), true);
  assert.equal(isOrderPlacementTool({ name: "whatif_order" }), true);
  assert.equal(isOrderPlacementTool({ name: "modify_order" }), true);
  assert.equal(isOrderPlacementTool({ name: "cancel_order" }), true);
  assert.equal(isOrderPlacementTool({ name: "answer_order_question" }), true);
  assert.equal(isOrderPlacementTool({ name: "create_order_instruction" }), true);
  assert.equal(isOrderPlacementTool({ name: "get_order_rules" }), true);
  assert.equal(isOrderPlacementTool({ name: "get_order_status" }), true);

  // Non-order tools should not be classified as order placement
  assert.equal(isOrderPlacementTool({ name: "get_market_data" }), false);
  assert.equal(isOrderPlacementTool({ name: "transfer_funds" }), false);
  assert.equal(isOrderPlacementTool({ name: "deleteAlert" }), false);

  // Read-only mode (allowOrders: false)
  assert.equal(isPermittedMcpTool({ name: "get_market_data" }, { allowOrders: false }), true);
  assert.equal(isPermittedMcpTool({ name: "submit_order" }, { allowOrders: false }), false);
  assert.equal(isPermittedMcpTool({ name: "cancel_order" }, { allowOrders: false }), false);
  assert.equal(isPermittedMcpTool({ name: "transfer_funds" }, { allowOrders: false }), false);

  // Order mode (allowOrders: true)
  assert.equal(isPermittedMcpTool({ name: "get_market_data" }, { allowOrders: true }), true);
  assert.equal(isPermittedMcpTool({ name: "submit_order" }, { allowOrders: true }), true);
  assert.equal(isPermittedMcpTool({ name: "preview_order" }, { allowOrders: true }), true);
  assert.equal(isPermittedMcpTool({ name: "cancel_order" }, { allowOrders: true }), true);
  assert.equal(isPermittedMcpTool({ name: "get_order_rules" }, { allowOrders: true }), true);

  // Dangerous non-order mutations and unallowlisted lookalikes remain strictly blocked even with allowOrders: true
  assert.equal(isPermittedMcpTool({ name: "transfer_funds" }, { allowOrders: true }), false);
  assert.equal(isPermittedMcpTool({ name: "deleteAlert" }, { allowOrders: true }), false);
  assert.equal(isPermittedMcpTool({ name: "closePosition" }, { allowOrders: true }), false);
  assert.equal(
    isPermittedMcpTool({ name: "submit_order_basket_liquidation" }, { allowOrders: true }),
    false,
  );
  assert.equal(
    isPermittedMcpTool(
      { name: "submit_order", annotations: { destructiveHint: true } },
      { allowOrders: true },
    ),
    true,
  );
  assert.equal(
    isPermittedMcpTool(
      { name: "create_order_instruction", annotations: { destructiveHint: true } },
      { allowOrders: true },
    ),
    true,
  );
  assert.equal(
    isPermittedMcpTool(
      { name: "cancel_order", annotations: { destructiveHint: true } },
      { allowOrders: true },
    ),
    true,
  );
  assert.equal(
    isPermittedMcpTool(
      { name: "transfer_funds", annotations: { destructiveHint: true } },
      { allowOrders: true },
    ),
    false,
  );

  // Categorization
  assert.equal(categorizeMcpTool("submit_order", "Submit a live order"), "orders");
  assert.equal(categorizeMcpTool("preview_order", "Preview margin and commission"), "orders");
  assert.equal(categorizeMcpTool("cancel_order", "Cancel an active order"), "orders");
  assert.equal(categorizeMcpTool("get_order_rules", "Get order rules for an instrument"), "orders");
});

test("IB MCP client - listReadOnlyTools, callReadOnlyTool, and loopback bridge enforce read-only & proxy tools", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-bridge-test-"));
  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await store.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-bridge",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read",
    accessToken: "bridge-secret-bearer-token",
    refreshToken: "bridge-refresh-token",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });

  const upstreamCalled = [];
  const realFetch = globalThis.fetch;
  const mockUpstreamFetch = async (_url, init = {}) => {
    const rpc = JSON.parse(init.body);
    if (rpc.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
        status: 200,
        headers: { "content-type": "application/json", "mcp-session-id": "upstream-sess-1" },
      });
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
              {
                name: "get_brokerage_accounts",
                inputSchema: { type: "object", properties: {} },
              },
              {
                name: "get_market_data",
                description: "Get live market data snapshot",
                inputSchema: { type: "object", properties: { symbol: { type: "string" } } },
              },
              {
                name: "get_historical_data",
                description: "Get daily or intraday bars",
                inputSchema: { type: "object", properties: { symbol: { type: "string" } } },
              },
              {
                name: "place_order",
                description: "Place a live order",
                inputSchema: { type: "object", properties: { symbol: { type: "string" } } },
              },
              {
                name: "create_order_instruction",
                description: "Create an instruction for user review",
                annotations: { destructiveHint: true },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (rpc.method === "tools/call") {
      upstreamCalled.push(rpc.params);
      if (rpc.params.name === "get_brokerage_accounts") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ accounts: ["U1234567"] }) }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.params.name === "get_market_data") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ symbol: "NVDA", lastPrice: 188.5 }) }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.params.name === "create_order_instruction") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {
            content: [{ type: "text", text: "mock pending approval" }],
          } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected upstream tool call: ${rpc.params.name}`);
    }
    throw new Error(`Unexpected method: ${rpc.method}`);
  };

  const client = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    fetchImpl: mockUpstreamFetch,
  });

  t.after(() => {
    client.cleanup();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const listed = await client.listReadOnlyTools({
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    accountAllowlist: "U1234567",
  });
  assert.equal(listed.ok, true);
  assert.deepEqual(
    listed.tools.map((tool) => tool.name),
    ["get_brokerage_accounts", "get_market_data", "get_historical_data"],
  );
  assert.deepEqual(listed.blockedTools, ["place_order", "create_order_instruction"]);
  assert.equal(listed.tools[1].category, "market_data");
  assert.equal(listed.tools[2].category, "historical");

  // Direct callReadOnlyTool blocks write/order tools and allowlist mismatches
  await assert.rejects(
    () =>
      client.callReadOnlyTool(
        "place_order",
        { symbol: "NVDA" },
        { mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public" },
      ),
    (err) => err.code === "READ_ONLY_POLICY_VIOLATION",
  );
  await assert.rejects(
    () =>
      client.callReadOnlyTool(
        "get_market_data",
        { accountId: "U9999999" },
        {
          mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
          accountAllowlist: "U1234567",
        },
      ),
    (err) => err.code === "ALLOWLIST_REJECTED",
  );
  await assert.rejects(
    () =>
      client.callReadOnlyTool(
        "get_market_data",
        { params: { filter: { acct_id: "U9999999" } } },
        {
          mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
          accountAllowlist: "U1234567",
        },
      ),
    (err) => err.code === "ALLOWLIST_REJECTED",
  );

  // Start loopback HTTP MCP bridge concurrently & test single-flight reuse over real loopback HTTP
  const [bridge, bridgeConcurrent] = await Promise.all([
    client.ensureMcpBridge(() => ({
      mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
      accountAllowlist: "U1234567",
    })),
    client.ensureMcpBridge(() => ({
      mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
      accountAllowlist: "U1234567",
    })),
  ]);
  assert.equal(bridgeConcurrent.url, bridge.url);
  assert.equal(bridgeConcurrent.port, bridge.port);
  assert.match(bridge.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/[a-f0-9]+$/);

  // Wrong path must return 404
  const badPathUrl = new URL(bridge.url);
  badPathUrl.pathname = "/mcp/wrong-secret";
  const badRes = await realFetch(badPathUrl.toString(), { method: "POST", body: "{}" });
  assert.equal(badRes.status, 404);

  // server/discover returns -32601 so agy falls back cleanly to initialize + tools/list
  const discoverRes = await realFetch(bridge.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover", params: {} }),
  });
  assert.equal(discoverRes.status, 200);
  const discoverJson = await discoverRes.json();
  assert.equal(discoverJson.error?.code, -32601);

  // tools/list returns read-only filtered tools (without exposing upstream OAuth tokens)
  const listRes = await realFetch(bridge.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
  });
  const listJson = await listRes.json();
  assert.deepEqual(
    listJson.result.tools.map((tool) => tool.name),
    ["get_brokerage_accounts", "get_market_data", "get_historical_data"],
  );

  // tools/call proxies get_market_data
  const callRes = await realFetch(bridge.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_market_data", arguments: { symbol: "NVDA" } },
    }),
  });
  const callJson = await callRes.json();
  assert.equal(callJson.result.isError, undefined);
  assert.match(callJson.result.content[0].text, /188\.5/);

  // tools/call blocks place_order through the loopback bridge too
  const blockedRes = await realFetch(bridge.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "place_order", arguments: { symbol: "NVDA" } },
    }),
  });
  const blockedJson = await blockedRes.json();
  assert.equal(blockedJson.result.isError, true);
  assert.match(blockedJson.result.content[0].text, /strict read-only/);
  assert.equal(
    upstreamCalled.some((p) => p.name === "place_order"),
    false,
  );

  // Per-turn URLs are isolated, enforce the staging allowlist, and are revoked independently.
  const settings = () => ({
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    accountAllowlist: "U1234567",
    allowOrders: true,
  });
  const [readOnlyTurn, approvedTurn] = await Promise.all([
    client.openMcpBridgeTurn(settings),
    client.openMcpBridgeTurn(settings, { stageOrder: true }),
  ]);
  assert.notEqual(readOnlyTurn.url, approvedTurn.url);
  const requestTurn = (url, method, params = {}) =>
    realFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method, params }),
    });
  const toolNames = async (turn) => {
    const response = await requestTurn(turn.url, "tools/list");
    return (await response.json()).result.tools.map(({ name }) => name);
  };
  assert.ok((await toolNames(approvedTurn)).includes("create_order_instruction"));
  assert.ok(!(await toolNames(approvedTurn)).includes("place_order"));
  assert.ok(!(await toolNames(readOnlyTurn)).includes("create_order_instruction"));
  const instruction = { name: "create_order_instruction", arguments: { symbol: "NVDA" } };
  const blockedStage = await requestTurn(readOnlyTurn.url, "tools/call", instruction);
  const blockedDirect = await requestTurn(approvedTurn.url, "tools/call", { name: "place_order" });
  assert.equal((await blockedStage.json()).result.isError, true);
  assert.equal((await blockedDirect.json()).result.isError, true);
  assert.equal(upstreamCalled.filter((p) => p.name === instruction.name).length, 0);
  const staged = await requestTurn(approvedTurn.url, "tools/call", instruction);
  assert.equal((await staged.json()).result.content[0].text, "mock pending approval");
  assert.equal(upstreamCalled.filter((p) => p.name === instruction.name).length, 1);
  approvedTurn.release();
  assert.equal((await requestTurn(approvedTurn.url, "tools/call", instruction)).status, 404);
  assert.ok((await toolNames(readOnlyTurn)).includes("get_market_data"));
  readOnlyTurn.release();
});

test("IB MCP client - listBridgeTools and callPermittedTool allow order placement tools when allowOrders: true", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-orders-test-"));
  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });
  await store.saveIbMcpAuth({
    endpoint: "https://api.ibkr.com/v1/api/mcp-public",
    clientId: "dyn-client-orders",
    tokenEndpoint: "https://api.ibkr.com/oauth2/api/v1/token",
    scope: "mcp.read mcp.write",
    accessToken: "orders-secret-bearer-token",
    refreshToken: "orders-refresh-token",
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });

  const upstreamCalled = [];
  const mockUpstreamFetch = async (_url, init = {}) => {
    const rpc = JSON.parse(init.body);
    if (rpc.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
        status: 200,
        headers: { "content-type": "application/json", "mcp-session-id": "upstream-sess-orders" },
      });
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
              {
                name: "get_brokerage_accounts",
                inputSchema: { type: "object", properties: {} },
              },
              {
                name: "get_market_data",
                description: "Get live market data snapshot",
                inputSchema: { type: "object", properties: { symbol: { type: "string" } } },
              },
              {
                name: "submit_order",
                description: "Submit an equity or option order",
                inputSchema: { type: "object", properties: { symbol: { type: "string" } } },
              },
              {
                name: "transfer_funds",
                description: "Transfer money out",
                inputSchema: { type: "object", properties: {} },
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (rpc.method === "tools/call") {
      upstreamCalled.push(rpc.params);
      if (rpc.params.name === "get_brokerage_accounts") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ accounts: ["U1234567"] }) }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (rpc.params.name === "submit_order") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ order_id: 123456, status: "Submitted" }) }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected upstream tool call: ${rpc.params.name}`);
    }
    throw new Error(`Unexpected method: ${rpc.method}`);
  };

  const client = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    fetchImpl: mockUpstreamFetch,
  });

  t.after(() => {
    client.cleanup();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // listReadOnlyTools should block submit_order and transfer_funds
  const readOnlyListed = await client.listReadOnlyTools({
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
  });
  assert.equal(readOnlyListed.ok, true);
  assert.deepEqual(
    readOnlyListed.tools.map((t) => t.name),
    ["get_brokerage_accounts", "get_market_data"],
  );
  assert.ok(readOnlyListed.blockedTools.includes("submit_order"));
  assert.ok(readOnlyListed.blockedTools.includes("transfer_funds"));

  // listBridgeTools with allowOrders: true should include submit_order in tools and only block transfer_funds
  const permittedListed = await client.listBridgeTools(
    { mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public" },
    { allowOrders: true },
  );
  assert.equal(permittedListed.ok, true);
  assert.deepEqual(
    permittedListed.tools.map((t) => t.name),
    ["get_brokerage_accounts", "get_market_data", "submit_order"],
  );
  assert.deepEqual(permittedListed.blockedTools, ["transfer_funds"]);
  const submitTool = permittedListed.tools.find((t) => t.name === "submit_order");
  assert.equal(submitTool?.category, "orders");

  // callPermittedTool allows submit_order when allowOrders: true
  const orderRes = await client.callPermittedTool(
    "submit_order",
    { symbol: "GOOGL", quantity: 1 },
    { mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public" },
    { allowOrders: true },
  );
  assert.equal(orderRes.ok, true);
  assert.deepEqual(orderRes.data, { order_id: 123456, status: "Submitted" });

  // callPermittedTool blocks dangerous operations even when allowOrders: true
  await assert.rejects(
    () =>
      client.callPermittedTool(
        "transfer_funds",
        {},
        { mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public" },
        { allowOrders: true },
      ),
    (err) => err.code === "READ_ONLY_POLICY_VIOLATION",
  );

  // callReadOnlyTool continues to reject submit_order
  await assert.rejects(
    () =>
      client.callReadOnlyTool(
        "submit_order",
        { symbol: "GOOGL" },
        { mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public" },
      ),
    (err) => err.code === "READ_ONLY_POLICY_VIOLATION",
  );
});

test("IB MCP OAuth - resolveAuthScope negotiates supported scopes with read-only fallback", () => {
  assert.equal(resolveAuthScope(["mcp.read", "mcp.write"]), "mcp.read mcp.write");
  assert.equal(resolveAuthScope(["mcp.read"]), "mcp.read");
  assert.equal(resolveAuthScope([]), "mcp.read mcp.write");
  assert.equal(resolveAuthScope(undefined), "mcp.read mcp.write");
  assert.equal(resolveAuthScope(["broker.readonly", "broker.extra"]), "broker.readonly");
  assert.equal(resolveAuthScope(["mcp.read"], "mcp.read custom.scope"), "mcp.read custom.scope");
});

test("IB MCP OAuth - direct well-known discovery skips GET /mcp-public probe and falls back to WWW-Authenticate when 404", async (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-discovery-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });

  // 1. Happy path: direct well-known succeeds -> GET /v1/api/mcp-public is NOT probed
  const happyCalls = [];
  const happyClient = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    retryDelayMs: 5,
    fetchImpl: async (url, init = {}) => {
      const target = String(url);
      happyCalls.push(`${init.method || "GET"} ${target}`);
      if (target === "https://api.ibkr.com/v1/api/mcp-public/.well-known/oauth-protected-resource") {
        return new Response(
          JSON.stringify({
            resource: "https://api.ibkr.com/v1/api/mcp-public",
            authorization_servers: ["https://api.ibkr.com"],
            scopes_supported: ["mcp.read"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target === "https://api.ibkr.com/.well-known/oauth-authorization-server") {
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://api.ibkr.com/oauth2/authorize",
            token_endpoint: "https://api.ibkr.com/oauth2/api/v1/token",
            registration_endpoint: "https://api.ibkr.com/oauth2/register",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${target}`);
    },
  });

  const happyMeta = await happyClient.discoverOAuthMetadata("https://api.ibkr.com/v1/api/mcp-public");
  assert.equal(happyMeta.authorizationEndpoint, "https://api.ibkr.com/oauth2/authorize");
  assert.deepEqual(happyCalls, [
    "GET https://api.ibkr.com/v1/api/mcp-public/.well-known/oauth-protected-resource",
    "GET https://api.ibkr.com/.well-known/oauth-authorization-server",
  ]);

  // 2. Fallback path: default well-known returns 404 -> probes GET endpoint for WWW-Authenticate resource_metadata
  const fallbackCalls = [];
  const fallbackClient = createIbMcpClient({
    settingsStore: store,
    openExternal: async () => {},
    retryDelayMs: 5,
    fetchImpl: async (url, init = {}) => {
      const target = String(url);
      fallbackCalls.push(`${init.method || "GET"} ${target}`);
      if (target === "https://api.ibkr.com/v1/api/mcp-public/.well-known/oauth-protected-resource") {
        return new Response("Not Found", { status: 404 });
      }
      if (target === "https://api.ibkr.com/v1/api/mcp-public") {
        return new Response("", {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://api.ibkr.com/custom/.well-known/oauth-protected-resource"',
          },
        });
      }
      if (target === "https://api.ibkr.com/custom/.well-known/oauth-protected-resource") {
        return new Response(
          JSON.stringify({
            authorization_servers: ["https://auth.ibkr.com"],
            scopes_supported: ["mcp.read", "mcp.write"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target === "https://auth.ibkr.com/.well-known/oauth-authorization-server") {
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://auth.ibkr.com/oauth2/authorize",
            token_endpoint: "https://auth.ibkr.com/oauth2/api/v1/token",
            registration_endpoint: "https://auth.ibkr.com/oauth2/register",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fallback request: ${target}`);
    },
  });

  const fallbackMeta = await fallbackClient.discoverOAuthMetadata("https://api.ibkr.com/v1/api/mcp-public");
  assert.equal(fallbackMeta.authorizationEndpoint, "https://auth.ibkr.com/oauth2/authorize");
  assert.deepEqual(fallbackCalls, [
    "GET https://api.ibkr.com/v1/api/mcp-public/.well-known/oauth-protected-resource",
    "GET https://api.ibkr.com/v1/api/mcp-public",
    "GET https://api.ibkr.com/custom/.well-known/oauth-protected-resource",
    "GET https://auth.ibkr.com/.well-known/oauth-authorization-server",
  ]);
});

test("IB MCP OAuth - enforces timeout floor and retries transient ECONNRESET/HTTP_TIMEOUT during discovery and DCR", async (t) => {
  assert.equal(MIN_OAUTH_HTTP_TIMEOUT_SEC, 30);
  assert.equal(resolveRemoteHttpTimeoutSec(10, 30), 30);
  assert.equal(resolveRemoteHttpTimeoutSec(45, 30), 45);
  assert.equal(resolveRemoteHttpTimeoutSec(undefined, 30), 30);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ib-mcp-retry-test-"));
  t.after(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const store = createSettingsStore({
    app: { getPath: () => tempDir },
    safeStorage: createFakeSafeStorage(),
    appendLog: () => {},
  });

  let prAttempts = 0;
  let authMetaAttempts = 0;
  let registerAttempts = 0;
  let dispatchCallback = null;

  const client = createIbMcpClient({
    settingsStore: store,
    minOAuthTimeoutSec: 0,
    retryDelayMs: 5,
    createHttpServer: (handler) => {
      dispatchCallback = handler;
      return {
        on() {},
        listen(_port, _host, onListening) {
          queueMicrotask(onListening);
        },
        address() {
          return { port: 49153 };
        },
        close() {},
      };
    },
    openExternal: async (authUrl) => {
      const parsed = new URL(authUrl);
      const state = parsed.searchParams.get("state");
      dispatchCallback(
        { url: `/callback?code=retry-auth-code&state=${encodeURIComponent(state)}` },
        { writeHead() {}, end() {} },
      );
    },
    fetchImpl: async (url) => {
      const target = String(url);
      if (target === "https://api.ibkr.com/v1/api/mcp-public/.well-known/oauth-protected-resource") {
        prAttempts += 1;
        if (prAttempts === 1) {
          const err = new TypeError("fetch failed");
          err.cause = { code: "ECONNRESET" };
          throw err;
        }
        return new Response(
          JSON.stringify({
            authorization_servers: ["https://api.ibkr.com"],
            scopes_supported: ["mcp.read"],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target === "https://api.ibkr.com/.well-known/oauth-authorization-server") {
        authMetaAttempts += 1;
        if (authMetaAttempts === 1) {
          const err = new Error("Request timed out after 30s (GET https://api.ibkr.com/.well-known/oauth-authorization-server)");
          err.code = "HTTP_TIMEOUT";
          throw err;
        }
        return new Response(
          JSON.stringify({
            authorization_endpoint: "https://api.ibkr.com/oauth2/authorize",
            token_endpoint: "https://api.ibkr.com/oauth2/api/v1/token",
            registration_endpoint: "https://api.ibkr.com/oauth2/register",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target === "https://api.ibkr.com/oauth2/register") {
        registerAttempts += 1;
        if (registerAttempts === 1) {
          const err = new TypeError("fetch failed");
          err.cause = { code: "ECONNRESET" };
          throw err;
        }
        return new Response(JSON.stringify({ client_id: "retry-client-id" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      if (target === "https://api.ibkr.com/oauth2/api/v1/token") {
        return new Response(
          JSON.stringify({
            access_token: "retry-access-token",
            refresh_token: "retry-refresh-token",
            expires_in: 3600,
            scope: "mcp.read",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    },
  });

  const authRes = await client.authorize({
    mcpEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    timeoutSec: 10,
  });
  assert.equal(authRes.ok, true, `authorize failed: ${authRes.error}`);
  assert.equal(prAttempts, 2);
  assert.equal(authMetaAttempts, 2);
  assert.equal(registerAttempts, 2);
});

test("createFetchWithTimeout normalizes generic AbortError into HTTP_TIMEOUT with sanitized target", async () => {
  const fetchWithTimeout = createFetchWithTimeout((_url, init = {}) => {
    return new Promise((_resolve, reject) => {
      init.signal.addEventListener(
        "abort",
        () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        },
        { once: true },
      );
    });
  });

  await assert.rejects(
    () =>
      fetchWithTimeout(
        "https://api.ibkr.com/oauth2/authorize?secret=123&code=abc",
        { method: "GET" },
        0.02,
      ),
    (err) => {
      assert.equal(err.code, "HTTP_TIMEOUT");
      assert.ok(err.message.includes("GET https://api.ibkr.com/oauth2/authorize"));
      assert.equal(err.message.includes("secret=123"), false);
      assert.equal(err.message.includes("code=abc"), false);
      return true;
    },
  );
});
