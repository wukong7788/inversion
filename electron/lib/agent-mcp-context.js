const fs = require("fs");
const path = require("path");
const { readConnectorSettings } = require("./agent-config");
const { isAgentOrderReviewTool, isReadOnlyMcpTool } = require("./ib-mcp-policy");

const DEFAULT_IB_MCP_ENDPOINT = "https://api.ibkr.com/v1/api/mcp-public";
const MAX_PROMPT_POSITIONS = 50;

const TOOL_CATEGORY_LABELS = {
  market_data: "Real-Time Quotes & Market Data",
  historical: "Historical Bars (Daily/Intraday)",
  options_contracts: "Contracts & Option Chains",
  scanner: "Market Scanners",
  account: "Account & Portfolio",
  orders: "Order Placement & Execution Tools",
  other: "Other Tools",
};

function formatIbkrMcpSnapshotContext(snapshot, endpoint, options = {}) {
  const conn = snapshot?.connection || {};
  const account = snapshot?.account || null;
  const allPositions = Array.isArray(snapshot?.positions) ? snapshot.positions : [];
  const positions = allPositions.slice(0, MAX_PROMPT_POSITIONS);
  const mcpTools = Array.isArray(options.mcpTools) ? options.mcpTools : [];
  const bridgeAttached = Boolean(options.bridgeAttached);
  const stageOrder = bridgeAttached && options.stageOrder === true;
  const cli = options.cli ?? "agy";
  const lines = [
    "[Connected Tool Context: IBKR MCP]",
    `Endpoint: ${conn.host || endpoint}`,
    `Environment: ${conn.env || "paper"}`,
    `Account: ${conn.accountId || "UNKNOWN"}`,
    `Snapshot Timestamp: ${conn.timestamp || "unavailable"}`,
  ];
  if (bridgeAttached) {
    lines.push(
      cli === "codex"
        ? "Live MCP Server: use the native Inversion IBKR MCP tools to query quotes, chains, and accounts."
        : 'Live MCP Server: ServerName="ibkr_readonly" (or "ibkr", loopback proxy). Use call_mcp_tool(ServerName="ibkr_readonly", ToolName=..., Arguments=...) to query quotes, chains, and account info.',
    );
  }
  if (mcpTools.length > 0) {
    lines.push(`MCP Tools Available (${mcpTools.length}):`);
    const grouped = new Map();
    for (const t of mcpTools) {
      const cat = t.category || "other";
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(t);
    }
    for (const [cat, items] of grouped.entries()) {
      const label = TOOL_CATEGORY_LABELS[cat] || cat;
      const summary = items
        .map((item) =>
          item.description ? `${item.name} (${item.description.slice(0, 60)})` : item.name,
        )
        .join("; ");
      lines.push(`- ${label}: ${summary}`);
    }
  } else if (Array.isArray(snapshot?.toolsDiscovered) && snapshot.toolsDiscovered.length > 0) {
    const readableTools = snapshot.toolsDiscovered.filter(isReadOnlyMcpTool);
    if (readableTools.length) lines.push(`MCP Tools: ${readableTools.join(", ")}`);
  }
  if (account) {
    lines.push(
      `Account Summary (${account.currency || "USD"}): NetLiq=${account.netLiquidation ?? "--"}, Cash=${account.totalCashValue ?? "--"}, AvailableFunds=${account.availableFunds ?? "--"}, BuyingPower=${account.buyingPower ?? "--"}, ExcessLiquidity=${account.excessLiquidity ?? "--"}`,
    );
  }
  if (options.onDemand) {
    lines.push(
      "Positions & Balances: not preloaded (fetch via IBKR MCP account/position tools only when the request needs IBKR portfolio or order data).",
    );
  } else if (positions.length > 0) {
    lines.push(
      `Positions (${allPositions.length} total${allPositions.length > positions.length ? `, showing first ${positions.length}` : ""}):`,
    );
    for (const pos of positions) {
      const contractParts = [pos.symbol || "UNKNOWN", pos.secType || "STK"];
      if (pos.expiry) contractParts.push(pos.expiry);
      if (pos.strike) contractParts.push(String(pos.strike));
      if (pos.right) contractParts.push(pos.right);
      const unrealizedPnl = pos.unrealizedPnl ?? pos.unrealizedPNL ?? "--";
      lines.push(
        `- ${contractParts.join(" ")}: qty=${pos.position ?? "--"}, mktPrice=${pos.marketPrice ?? "--"}, mktValue=${pos.marketValue ?? "--"}, uPnL=${unrealizedPnl}`,
      );
    }
  } else {
    lines.push("Positions: 0");
  }
  lines.push(
    stageOrder
      ? "Order Review Policy: REVIEW_AND_APPROVE staging via create_order_instruction is available when the user explicitly requests creating/staging an order in this request. Never stage an order without explicit user chat intent. Verify the account, conids, quantity, and limit price with the user if unclear. Report the instruction ID, contract, side, quantity, and price; final approval must occur in IBKR Mobile or Client Portal."
      : "Order Review Policy: IBKR access is read-only for this request.",
  );
  lines.push("[/Connected Tool Context]");
  return lines.join("\n");
}

async function buildIbkrMcpPromptContext({
  ibManager,
  settingsStore,
  appendLog = () => {},
  bridgeAttached = false,
  stageOrder = false,
  cli = "agy",
}) {
  const ibSettings = settingsStore?.readIbSettings ? settingsStore.readIbSettings() : {};
  const endpoint = ibSettings.mcpEndpoint || DEFAULT_IB_MCP_ENDPOINT;
  if (!ibManager) {
    return `[Connected Tool Context: IBKR MCP]\nStatus: enabled, but IBKR manager is unavailable in this runtime.\n[/Connected Tool Context]`;
  }
  const authStatus = ibManager.getMcpAuthStatus ? await ibManager.getMcpAuthStatus() : null;
  if (!authStatus?.connected) {
    const reason = authStatus?.expired ? "OAuth authorization expired" : "OAuth not authorized";
    return `[Connected Tool Context: IBKR MCP]\nStatus: enabled (${endpoint}), ${reason}. Instruct the user to authorize IBKR MCP before relying on live account/position data.\n[/Connected Tool Context]`;
  }
  let timeoutHandle = null;
  const timeoutSec = Math.min(Math.max(Number(ibSettings.timeoutSec) || 15, 2), 30);
  try {
    const mcpSettings = {
      ...ibSettings,
      provider: "mcp",
      timeoutSec,
      allowOrders: false,
    };
    let toolsDeadlineHandle = null;
    const rawToolsPromise =
      typeof ibManager.listMcpTools === "function"
        ? ibManager.listMcpTools(mcpSettings, { allowOrders: stageOrder }).catch(() => null)
        : Promise.resolve(null);
    // When the live MCP bridge is attached, don't block message dispatch on cold OAuth/tools-list HTTPS calls;
    // agy/codex discovers tools natively over the loopback bridge if the cached catalog isn't ready within 120ms.
    const toolsPromise = bridgeAttached
      ? Promise.race([
          rawToolsPromise,
          new Promise((resolve) => {
            toolsDeadlineHandle = setTimeout(() => resolve(null), 120);
          }),
        ]).finally(() => {
          if (toolsDeadlineHandle) clearTimeout(toolsDeadlineHandle);
        })
      : rawToolsPromise;
    // When the live MCP bridge is attached, skip the slow pre-turn IBKR snapshot round-trip;
    // the Agent can call account/position tools on-demand only when the request needs IBKR data.
    const snapshotPromise = bridgeAttached
      ? Promise.resolve(null)
      : ibManager.run("snapshot", mcpSettings);
    const timeoutPromise = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new Error(`IBKR MCP snapshot timed out after ${timeoutSec}s`));
      }, timeoutSec * 1000);
    });
    const [snapshot, toolsResult] = await Promise.race([
      Promise.all([snapshotPromise, toolsPromise]),
      timeoutPromise,
    ]);
    const mcpTools =
      toolsResult?.ok && Array.isArray(toolsResult.tools)
        ? toolsResult.tools.filter(
            (tool) => isReadOnlyMcpTool(tool) || (stageOrder && isAgentOrderReviewTool(tool)),
          )
        : [];
    const contextOptions = {
      mcpTools,
      bridgeAttached,
      stageOrder,
      cli,
      onDemand: bridgeAttached,
    };
    if (bridgeAttached) {
      return formatIbkrMcpSnapshotContext(
        {
          connection: {
            host: endpoint,
            env: ibSettings.environment || "paper",
            accountId: toolsResult?.accountId || authStatus.maskedAccountId || "OAUTH",
            timestamp: toolsResult?.timestamp || "on-demand",
          },
          positions: [],
        },
        endpoint,
        contextOptions,
      );
    }
    if (snapshot?.ok) {
      return formatIbkrMcpSnapshotContext(snapshot, endpoint, contextOptions);
    }
    if (mcpTools.length > 0) {
      return formatIbkrMcpSnapshotContext(
        {
          connection: {
            host: endpoint,
            env: ibSettings.environment || "paper",
            accountId: toolsResult.accountId || authStatus.maskedAccountId || "OAUTH",
            timestamp: toolsResult.timestamp,
          },
          positions: [],
        },
        endpoint,
        contextOptions,
      );
    }
    const errText = snapshot?.error || "Unable to fetch IBKR MCP snapshot.";
    return `[Connected Tool Context: IBKR MCP]\nStatus: enabled (${endpoint}), snapshot unavailable: ${errText}\n[/Connected Tool Context]`;
  } catch (error) {
    appendLog(`[agent] IBKR MCP snapshot error: ${error.message}`);
    return `[Connected Tool Context: IBKR MCP]\nStatus: enabled (${endpoint}), snapshot error: ${error.message}\n[/Connected Tool Context]`;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}

/**
 * Manages staging and cleanup of the local IBKR MCP plugin directory passed to Agy via `--add-dir`.
 */
function createIbkrMcpBridgeWorkspace({
  mcpBridgeRootDir,
  ibManager,
  settingsStore,
  appendLog = () => {},
}) {
  let generation = 0;
  const active = new Set();

  function removeWorkspace(dir) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      appendLog(`[agent] Failed to clean IBKR MCP workspace: ${error.message}`);
    }
  }

  function clearIbkrMcpBridgeWorkspace() {
    generation += 1;
    for (const release of active) release();
    removeWorkspace(path.join(mcpBridgeRootDir, ".agents", "plugins", "ibkr"));
  }

  async function prepareIbkrMcpTurn({ cli, stageOrder }) {
    const currentGeneration = generation;
    let bridge;
    let workspace;
    function release() {
      if (!active.delete(release)) return;
      bridge?.release?.();
      if (workspace) removeWorkspace(workspace);
    }

    try {
      if (typeof ibManager?.openMcpBridgeTurn !== "function") return null;
      const authStatus = await ibManager.getMcpAuthStatus?.();
      if (!authStatus?.connected || currentGeneration !== generation) return null;
      bridge = await ibManager.openMcpBridgeTurn(() => settingsStore?.readIbSettings?.() ?? {}, {
        stageOrder,
      });
      if (!bridge?.url || currentGeneration !== generation) {
        bridge?.release?.();
        return null;
      }
      active.add(release);
      const isActive = () => active.has(release);
      if (cli === "codex") return { url: bridge.url, release, isActive };

      fs.mkdirSync(mcpBridgeRootDir, { recursive: true, mode: 0o700 });
      workspace = fs.mkdtempSync(path.join(mcpBridgeRootDir, "turn-"));
      const pluginDir = path.join(workspace, ".agents", "plugins", "ibkr");
      fs.mkdirSync(pluginDir, { recursive: true });
      fs.writeFileSync(
        path.join(pluginDir, "plugin.json"),
        JSON.stringify({ name: "ibkr" }, null, 2),
        { encoding: "utf8", mode: 0o600 },
      );
      fs.writeFileSync(
        path.join(pluginDir, "mcp_config.json"),
        JSON.stringify(
          {
            mcpServers: {
              ibkr: {
                url: bridge.url,
              },
              readonly: {
                url: bridge.url,
              },
              ibkr_readonly: {
                url: bridge.url,
              },
            },
          },
          null,
          2,
        ),
        { encoding: "utf8", mode: 0o600 },
      );
      return { workspace, release, isActive };
    } catch (error) {
      release();
      appendLog(`[agent] Failed to prepare IBKR MCP bridge workspace: ${error.message}`);
      return null;
    }
  }

  return {
    clearIbkrMcpBridgeWorkspace,
    prepareIbkrMcpTurn,
  };
}

async function buildConnectorsPayload({
  connectorsPath,
  settingsStore,
  ibManager,
  appendLog = () => {},
}) {
  const stored = readConnectorSettings(connectorsPath, appendLog);
  const ibSettings = settingsStore?.readIbSettings ? settingsStore.readIbSettings() : {};
  const endpoint = ibSettings.mcpEndpoint || DEFAULT_IB_MCP_ENDPOINT;
  const auth = ibManager?.getMcpAuthStatus ? await ibManager.getMcpAuthStatus() : null;
  return {
    ibkrMcp: {
      id: "ibkrMcp",
      name: "IBKR MCP",
      enabled: Boolean(stored.ibkrMcp),
      endpoint,
      auth,
    },
  };
}

module.exports = {
  DEFAULT_IB_MCP_ENDPOINT,
  buildConnectorsPayload,
  buildIbkrMcpPromptContext,
  createIbkrMcpBridgeWorkspace,
  formatIbkrMcpSnapshotContext,
};
