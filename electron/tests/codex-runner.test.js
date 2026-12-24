const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CodexRunner } = require("../lib/codex-runner");
const { createAgentRuntime } = require("../lib/agent-runtime");
const { buildMoomooQuoteArgs } = require("../lib/agent-moomoo-query");

const fixture = `#!/usr/bin/env node
const { createInterface } = require("node:readline");
const assert = require("node:assert/strict");
const fs = require("node:fs");
if (process.argv[2] === "--version") {
  console.log(fs.existsSync("codex-updated") ? "codex-cli 0.166.0" : "codex-cli 0.165.0");
  process.exit();
}
if (process.argv[2] === "update") {
  fs.writeFileSync("codex-updated", "");
  process.exit();
}
const send = (payload) => process.stdout.write(JSON.stringify(payload) + "\\n");
const notify = (method, params) => send({ method, params: { threadId: "thread-1", ...params } });
let bridgeAttached = false;
const model = (model, supportedReasoningEfforts, isDefault = false) => ({
  model,
  isDefault,
  displayName: model,
  supportedReasoningEfforts: supportedReasoningEfforts.map(reasoningEffort => ({ reasoningEffort })),
  defaultReasoningEffort: supportedReasoningEfforts[0],
});
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === "moomoo-probe") {
    const { result } = JSON.parse(line);
    assert.equal(result.success, false);
    assert.match(result.contentItems[0].text, /支持范围/);
    notify("item/agentMessage/delta", { delta: " reply" });
    notify("item/completed", { item: { type: "agentMessage", text: "Codex reply", phase: "final_answer" } });
    notify("turn/completed", { turn: { status: "completed" } });
    return;
  }
  const respond = (result) => send({ id, result });
  if (method === "initialize") respond({ userAgent: "codex_cli/0.165.0" });
  if (method === "model/list") respond(params.cursor
    ? { data: [model("research", ["none", "low"])], nextCursor: null }
    : { data: [model("analysis", ["medium", "max"], true)], nextCursor: "page2" });
  if (method === "config/read") respond({ config: { mcp_servers: { personal_broker: {}, inversion_ibkr: {} } } });
  if (method === "thread/start") {
    assert.equal(params.model, "analysis");
    assert.equal(params.sandbox, "read-only");
    assert.equal(params.ephemeral, true);
    assert.equal(params.config["mcp_servers.personal_broker.enabled"], false);
    assert.equal(params.config["mcp_servers.inversion_ibkr.enabled"], false);
    assert.equal(params.dynamicTools[0].name, "inversion_moomoo_quote");
    bridgeAttached = Boolean(params.config["mcp_servers.inversion_ibkr_1"]?.enabled);
    if (bridgeAttached) {
      assert.equal(params.config["mcp_servers.inversion_ibkr_1"].url, "http://127.0.0.1:4567/mcp/test-capability");
    }
    respond({
      thread: { id: "thread-1" },
      sandbox: { type: "readOnly", networkAccess: false },
      approvalPolicy: "never",
    });
  }
  if (method === "turn/start") {
    assert.equal(params.effort, "max");
    assert.match(params.input[0].text, /Previous Agy reply/);
    respond({ turn: { id: "turn-1", status: "inProgress" } });
    notify("item/reasoning/summaryTextDelta", { delta: "Checking" });
    notify("item/agentMessage/delta", { delta: "Codex" });
    if (params.input[0].text.endsWith("[stall]")) {
      assert.equal(bridgeAttached, false);
      return;
    }
    assert.equal(bridgeAttached, true);
    assert.match(params.input[0].text, /native Inversion IBKR MCP tools/);
    const item = { type: "mcpToolCall", id: "ibkr-1", server: "inversion_ibkr_1", tool: "get_price_snapshot", arguments: { symbol: "AAPL" } };
    notify("item/started", { item });
    notify("item/completed", { item: { ...item, result: { content: [] }, status: "completed" } });
    send({ id: "moomoo-probe", method: "item/tool/call", params: { tool: "inversion_moomoo_quote", threadId: "thread-1", callId: "probe", arguments: { command: "auth" } } });
  }
});
`;

test(
  "Agent Chat routes the catalog, model effort, streamed replies and stop to Codex",
  {
    skip: process.platform === "win32",
    timeout: 10_000,
  },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "stock-codex-test-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const binary = path.join(root, "codex");
    fs.writeFileSync(binary, fixture, { mode: 0o700 });
    const codexRunner = new CodexRunner({ projectRoot: root });
    codexRunner.dirs.unshift(root);

    const handlers = new Map();
    const events = [];
    const waiters = new Map();
    const sender = {};
    let agyRuns = 0;
    let bridgeStarts = 0;
    const agyPrompts = [];
    let releasedBridges = 0;
    const runtime = createAgentRuntime({
      app: { getPath: () => root },
      ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
      settingsStore: { readIntegrationSettings: () => ({}) },
      ibManager: {
        getMcpAuthStatus: async () => ({ connected: true }),
        openMcpBridgeTurn: async (_settingsProvider, options) => {
          assert.equal(options.stageOrder, true);
          bridgeStarts += 1;
          return {
            url: "http://127.0.0.1:4567/mcp/test-capability",
            release: () => { releasedBridges += 1; },
          };
        },
        run: async () => ({ ok: true }),
      },
      getWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          send: (_channel, event) => {
            events.push(event);
            waiters.get(event.type === "run_status" ? event.status : event.type)?.(event);
          },
        },
      }),
      assertTrustedSender: (event) => assert.equal(event, sender),
      appendLog: () => {},
      projectRoot: root,
      codexRunner,
      agyRunner: {
        checkAvailability: () => ({ available: true }),
        async runPrompt({ prompt, agyConversationId, onComplete }) {
          agyRuns += 1;
          agyPrompts.push({ prompt, agyConversationId });
          onComplete({ text: "Previous Agy reply", agyConversationId: "agy-native-id" });
        },
        abortRun: () => false,
      },
    });
    t.after(runtime.cleanup);
    const invoke = (name, payload) => handlers.get(`agent:${name}`)(sender, payload);

    const { version, models } = await invoke("getCodexStatus");
    assert.equal(version, "0.165.0");
    assert.deepEqual(
      models.map(({ id, efforts }) => [id, efforts.map(({ value }) => value)]),
      [
        ["analysis", ["medium", "max"]],
        ["research", ["none", "low"]],
      ],
    );
    const { conversationId } = invoke("createConversation");
    await invoke("sendMessage", { conversationId, message: "Start on Agy" });
    const request = { conversationId, cli: "codex", model: "analysis", message: "Use Codex" };
    await assert.rejects(invoke("sendMessage", { ...request, effort: "none" }), /不支持该推理强度/);
    assert.equal(
      invoke("getConversation", conversationId).events.filter((e) => e.type === "message").length,
      2,
    );

    const waitFor = (key) => new Promise((resolve) => waiters.set(key, resolve));
    const done = waitFor("done");
    const { runId } = await invoke("sendMessage", {
      ...request,
      effort: "max",
      connectors: { ibkrMcp: true },
    });
    assert.equal((await done).runId, runId);
    const session = invoke("getConversation", conversationId);
    assert.equal(session.agyConversationId, "agy-native-id");
    assert.equal(invoke("listConversations")[0].replySource, "mixed");
    assert.ok(
      events.some(
        (e) => e.type === "token" && e.runId === runId && e.cli === "codex" &&
          e.accumulated === "Codex reply",
      ),
    );
    assert.ok(
      session.events.some(
        (e) => e.type === "message" && e.runId === runId && e.cli === "codex" &&
          e.thinking === "Checking",
      ),
    );
    assert.equal(agyRuns, 1);
    assert.equal(bridgeStarts, 1);
    assert.equal(releasedBridges, 1);
    assert.ok(
      session.events.some(
        (event) =>
          event.type === "tool_call" &&
          event.skillId === "ibkr" &&
          event.actionId === "get_price_snapshot",
      ),
    );
    assert.ok(
      session.events.some((event) => event.type === "tool_result" && event.status === "success"),
    );

    const token = waitFor("token");
    const stopped = await invoke("sendMessage", { ...request, message: "[stall]", effort: "max" });
    await token;
    const cancelled = waitFor("cancelled");
    assert.equal(invoke("stopRun", stopped.runId), true);
    assert.equal((await cancelled).runId, stopped.runId);
    assert.equal(invoke("stopRun", stopped.runId), false);
    assert.equal(bridgeStarts, 1);

    await invoke("sendMessage", { conversationId, message: "Continue in Agy" });
    assert.equal(agyPrompts[1].agyConversationId, "agy-native-id");
    assert.match(agyPrompts[1].prompt, /"cli":"codex","content":"Codex reply"/);
    await invoke("sendMessage", { conversationId, message: "Still in Agy" });
    assert.doesNotMatch(agyPrompts[2].prompt, /Codex reply/);
    assert.deepEqual(await invoke("checkCodexUpdate"), {
      ok: true,
      updated: true,
      upToDate: false,
      previousVersion: "0.165.0",
      currentVersion: "0.166.0",
      message: "Codex CLI 更新检查完成。",
    });
  },
);

test("Moomoo Codex connector permits market data and controlled trading arguments while blocking auth/config", () => {
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "option chain",
      symbols: ["US.AAPL"],
      flags: ["--start=2026-12-01"],
    }),
    ["option", "chain", "US.AAPL", "--start=2026-12-01", "--format", "json"],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "kline",
      symbols: ["US.NVDA"],
      flags: ["--ktype=2", "--num=60", "--autype=1"],
    }),
    ["kline", "US.NVDA", "--ktype=2", "--num=60", "--autype=1", "--format", "json"],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "option-event",
      symbols: [],
      flags: ["--option-market=US_SECURITY", "--symbol=US.NVDA"],
    }),
    ["option-event", "--option-market=US_SECURITY", "--symbol=US.NVDA", "--format", "json"],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "economic-calendar-list",
      symbols: [],
      flags: ["--market=US", "--only-focus"],
    }),
    ["economic-calendar-list", "--market=US", "--only-focus", "--format", "json"],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "unusual derivatives-activity",
      symbols: ["US.NVDA"],
    }),
    ["unusual", "derivatives-activity", "US.NVDA", "--format", "json"],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "order buy",
      symbols: ["US.AAPL", "1"],
      flags: ["--account=12345", "--type=limit", "--price=180", "--execute=ABC"],
    }),
    [
      "order",
      "buy",
      "US.AAPL",
      "1",
      "--account=12345",
      "--type=limit",
      "--price=180",
      "--execute=ABC",
      "--format",
      "json",
    ],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "sim order sell",
      symbols: ["US.NVDA", "2"],
      flags: ["--account=SIM123", "--market=US", "--type=limit", "--price=150"],
    }),
    [
      "sim",
      "order",
      "sell",
      "US.NVDA",
      "2",
      "--account=SIM123",
      "--market=US",
      "--type=limit",
      "--price=150",
      "--format",
      "json",
    ],
  );
  assert.deepEqual(
    buildMoomooQuoteArgs({
      command: "account funds",
      flags: ["--account=12345", "--currency=USD"],
    }),
    ["account", "funds", "--account=12345", "--currency=USD", "--format", "json"],
  );
  for (const blocked of ["auth", "auth login", "config", "crypto", "watchlist"]) {
    assert.throws(() => buildMoomooQuoteArgs({ command: blocked }), /支持范围/);
  }
  for (const badFlag of ["--token-file=/tmp/token", "--token-file", "--ktype"]) {
    assert.throws(
      () => buildMoomooQuoteArgs({ command: "snapshot", flags: [badFlag] }),
      /支持范围/,
    );
  }
  assert.throws(
    () => buildMoomooQuoteArgs({ command: "snapshot", symbols: ["--token-file"] }),
    /标的代码/,
  );
});
