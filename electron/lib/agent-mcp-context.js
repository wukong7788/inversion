const fs = require("fs");
const path = require("path");
const { readConnectorSettings } = require("./agent-config");
const { getBrokerMcpConfig, listBrokerMcpConfigs } = require("./broker-mcp-registry");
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

function formatBrokerMcpSnapshotContext(brokerConfig, authStatus, endpoint, options = {}) {
  const mcpTools = Array.isArray(options.mcpTools) ? options.mcpTools : [];
  const bridgeAttached = Boolean(options.bridgeAttached);
  const stageOrder = bridgeAttached && options.stageOrder === true;
  const cli = options.cli ?? "agy";
  const lines = [
    `[Connected Tool Context: ${brokerConfig.displayName}]`,
    `Endpoint: ${endpoint}`,
    `Account: ${authStatus?.maskedAccountId || "OAUTH"}`,
  ];
  if (bridgeAttached) {
    lines.push(
      cli === "codex"
        ? `Live MCP Server: use the native Inversion ${brokerConfig.displayName} tools (${brokerConfig.serverName}) to query market data, holdings, and place/manage orders.`
        : `Live MCP Server: ServerName="${brokerConfig.serverName}" (loopback proxy). Use call_mcp_tool(ServerName="${brokerConfig.serverName}", ToolName=..., Arguments=...) to query quotes, holdings, and place/manage orders.`,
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
        .slice(0, 30)
        .map((item) =>
          item.description ? `${item.name} (${item.description.slice(0, 50)})` : item.name,
        )
        .join("; ");
      lines.push(`- ${label}: ${summary}${items.length > 30 ? ` (+${items.length - 30} more)` : ""}`);
    }
  }
  lines.push(
    stageOrder
      ? brokerConfig.orderNotice
      : `Order Review Policy: ${brokerConfig.displayName} access is read-only for this request.`,
  );
  lines.push("[/Connected Tool Context]");
  return lines.join("\n");
}

async function buildBrokerMcpPromptContext({
  brokerId,
  brokerMcpManager,
  ibManager,
  settingsStore,
  appendLog = () => {},
  bridgeAttached = false,
  stageOrder = false,
  cli = "agy",
}) {
  const config = getBrokerMcpConfig(brokerId);
  if (!config) return "";
  if (config.id === "ibkr") {
    return buildIbkrMcpPromptContext({
      ibManager,
      settingsStore,
      appendLog,
      bridgeAttached,
      stageOrder,
      cli,
    });
  }
  const settings = settingsStore?.readBrokerMcpSettings
    ? settingsStore.readBrokerMcpSettings(config.id)
    : { mcpEndpoint: config.defaultEndpoint, timeoutSec: 20 };
  const endpoint = settings.mcpEndpoint || config.defaultEndpoint;
  if (!brokerMcpManager) {
    return `[Connected Tool Context: ${config.displayName}]\nStatus: enabled, but broker MCP manager is unavailable in this runtime.\n[/Connected Tool Context]`;
  }
  const authStatus = await brokerMcpManager.getAuthStatus(config.id).catch(() => null);
  if (!authStatus?.connected) {
    const reason = authStatus?.expired ? "OAuth authorization expired" : "OAuth not authorized";
    return `[Connected Tool Context: ${config.displayName}]\nStatus: enabled (${endpoint}), ${reason}. Instruct the user to authorize ${config.displayName} in Settings or Connectors before relying on live account/order tools.\n[/Connected Tool Context]`;
  }

  let toolsDeadlineHandle = null;
  let mcpTools = [];
  try {
    const rawToolsPromise = brokerMcpManager
      .listTools(config.id, { allowOrders: Boolean(bridgeAttached && stageOrder) })
      .catch(() => null);
    const toolsResult = await Promise.race([
      rawToolsPromise,
      new Promise((resolve) => {
        toolsDeadlineHandle = setTimeout(() => resolve(null), 150);
      }),
    ]);
    if (toolsResult?.ok && Array.isArray(toolsResult.tools)) {
      mcpTools = toolsResult.tools.filter(
        (tool) =>
          isReadOnlyMcpTool(tool) ||
          (bridgeAttached &&
            stageOrder &&
            isAgentOrderReviewTool(tool, config.orderPolicyMode)),
      );
    }
  } catch (error) {
    appendLog(`[agent] ${config.displayName} tool preview error: ${error.message}`);
  } finally {
    if (toolsDeadlineHandle) clearTimeout(toolsDeadlineHandle);
  }

  return formatBrokerMcpSnapshotContext(config, authStatus, endpoint, {
    mcpTools,
    bridgeAttached,
    stageOrder,
    cli,
  });
}

/**
 * Manages staging and cleanup of local broker MCP plugin directories passed to Agy via `--add-dir`.
 */
function createIbkrMcpBridgeWorkspace({
  mcpBridgeRootDir,
  ibManager,
  brokerMcpManager = null,
  settingsStore,
  appendLog = () => {},
}) {
  const generations = new Map();
  const active = new Map(); // release -> Set<brokerId>

  function getBrokerGen(brokerId) {
    return generations.get(brokerId) || 0;
  }

  function removeWorkspace(dir) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      appendLog(`[agent] Failed to clean MCP bridge workspace: ${error.message}`);
    }
  }

  function clearBrokerMcpBridgeWorkspace(brokerId = null) {
    if (!brokerId) {
      for (const config of listBrokerMcpConfigs()) {
        generations.set(config.id, getBrokerGen(config.id) + 1);
      }
      for (const release of [...active.keys()]) release();
      for (const config of listBrokerMcpConfigs()) {
        removeWorkspace(path.join(mcpBridgeRootDir, ".agents", "plugins", config.serverName));
      }
      return;
    }
    generations.set(brokerId, getBrokerGen(brokerId) + 1);
    for (const [release, brokerIds] of [...active.entries()]) {
      if (brokerIds.has(brokerId)) {
        release();
      }
    }
    const config = getBrokerMcpConfig(brokerId);
    if (config) {
      removeWorkspace(path.join(mcpBridgeRootDir, ".agents", "plugins", config.serverName));
    }
  }

  function clearIbkrMcpBridgeWorkspace() {
    clearBrokerMcpBridgeWorkspace();
  }

  async function openBridgeForBroker(config, stageOrder) {
    if (config.id === "ibkr") {
      if (typeof ibManager?.openMcpBridgeTurn !== "function") return null;
      const authStatus = await ibManager.getMcpAuthStatus?.();
      if (!authStatus?.connected) return null;
      return await ibManager.openMcpBridgeTurn(() => settingsStore?.readIbSettings?.() ?? {}, {
        stageOrder,
      });
    }
    if (typeof brokerMcpManager?.openMcpBridgeTurn !== "function") return null;
    const authStatus = await brokerMcpManager.getAuthStatus?.(config.id);
    if (!authStatus?.connected) return null;
    return await brokerMcpManager.openMcpBridgeTurn(
      config.id,
      () => settingsStore?.readBrokerMcpSettings?.(config.id) ?? {},
      { stageOrder },
    );
  }

  async function prepareBrokerMcpTurns({ enabledMap = {}, cli, stageOrder }) {
    const enabledConfigs = listBrokerMcpConfigs().filter((cfg) => Boolean(enabledMap[cfg.connectorId]));
    if (enabledConfigs.length === 0) return null;

    const startGens = new Map(enabledConfigs.map((cfg) => [cfg.id, getBrokerGen(cfg.id)]));
    const openedBridges = [];
    let workspace = null;
    function release() {
      if (!active.delete(release)) return;
      for (const entry of openedBridges) {
        entry.bridge?.release?.();
      }
      if (workspace) removeWorkspace(workspace);
    }

    try {
      const settled = await Promise.allSettled(
        enabledConfigs.map(async (config) => ({
          config,
          bridge: await openBridgeForBroker(config, stageOrder),
        })),
      );

      for (const item of settled) {
        if (item.status === "rejected") {
          appendLog(`[agent] Failed to open broker MCP bridge turn: ${item.reason?.message || item.reason}`);
          continue;
        }
        const { config, bridge } = item.value;
        if (!bridge?.url) continue;
        if (startGens.get(config.id) !== getBrokerGen(config.id)) {
          bridge?.release?.();
          continue;
        }
        openedBridges.push({ config, bridge });
      }

      if (openedBridges.length === 0) return null;

      active.set(release, new Set(openedBridges.map(({ config }) => config.id)));
      const isActive = () => active.has(release);
      const bridgesById = Object.fromEntries(
        openedBridges.map(({ config, bridge }) => [config.id, bridge]),
      );

      if (cli === "codex") {
        const mcpServers = openedBridges.map(({ config, bridge }) => ({
          id: config.id,
          serverName: config.serverName,
          managedCodexServer: config.managedCodexServer,
          displayName: config.displayName,
          url: bridge.url,
        }));
        return {
          mcpServers,
          ibkrMcpUrl: bridgesById.ibkr?.url,
          bridgesById,
          release,
          isActive,
        };
      }

      fs.mkdirSync(mcpBridgeRootDir, { recursive: true, mode: 0o700 });
      workspace = fs.mkdtempSync(path.join(mcpBridgeRootDir, "turn-"));
      for (const { config, bridge } of openedBridges) {
        const pluginDir = path.join(workspace, ".agents", "plugins", config.serverName);
        fs.mkdirSync(pluginDir, { recursive: true });
        fs.writeFileSync(
          path.join(pluginDir, "plugin.json"),
          JSON.stringify({ name: config.serverName }, null, 2),
          { encoding: "utf8", mode: 0o600 },
        );
        const mcpServersPayload =
          config.id === "ibkr"
            ? {
                ibkr: { url: bridge.url },
                readonly: { url: bridge.url },
                ibkr_readonly: { url: bridge.url },
              }
            : {
                [config.serverName]: { url: bridge.url },
              };
        fs.writeFileSync(
          path.join(pluginDir, "mcp_config.json"),
          JSON.stringify({ mcpServers: mcpServersPayload }, null, 2),
          { encoding: "utf8", mode: 0o600 },
        );
      }
      return { workspace, bridgesById, release, isActive };
    } catch (error) {
      release();
      appendLog(`[agent] Failed to prepare broker MCP bridge workspace: ${error.message}`);
      return null;
    }
  }

  async function prepareIbkrMcpTurn({ cli, stageOrder }) {
    const prepared = await prepareBrokerMcpTurns({
      enabledMap: { ibkrMcp: true },
      cli,
      stageOrder,
    });
    if (!prepared) return null;
    return {
      workspace: prepared.workspace,
      url: prepared.ibkrMcpUrl,
      release: prepared.release,
      isActive: prepared.isActive,
    };
  }

  return {
    clearBrokerMcpBridgeWorkspace,
    clearIbkrMcpBridgeWorkspace,
    prepareBrokerMcpTurns,
    prepareIbkrMcpTurn,
  };
}

async function buildConnectorsPayload({
  connectorsPath,
  settingsStore,
  ibManager,
  brokerMcpManager = null,
  appendLog = () => {},
}) {
  const stored = readConnectorSettings(connectorsPath, appendLog);
  const ibSettings = settingsStore?.readIbSettings ? settingsStore.readIbSettings() : {};
  const ibEndpoint = ibSettings.mcpEndpoint || DEFAULT_IB_MCP_ENDPOINT;
  const ibAuth = ibManager?.getMcpAuthStatus ? await ibManager.getMcpAuthStatus() : null;

  const payload = {
    ibkrMcp: {
      id: "ibkrMcp",
      brokerId: "ibkr",
      name: "IBKR MCP",
      enabled: Boolean(stored.ibkrMcp),
      endpoint: ibEndpoint,
      endpointPresets: getBrokerMcpConfig("ibkr")?.endpointPresets || [],
      auth: ibAuth,
    },
  };

  for (const config of listBrokerMcpConfigs()) {
    if (config.id === "ibkr") continue;
    const settings = settingsStore?.readBrokerMcpSettings
      ? settingsStore.readBrokerMcpSettings(config.id)
      : { mcpEndpoint: config.defaultEndpoint };
    const auth = brokerMcpManager?.getAuthStatus
      ? await brokerMcpManager.getAuthStatus(config.id).catch(() => null)
      : settingsStore?.publicBrokerMcpAuth
        ? await settingsStore.publicBrokerMcpAuth(config.id).catch(() => null)
        : null;
    payload[config.connectorId] = {
      id: config.connectorId,
      brokerId: config.id,
      name: config.displayName,
      enabled: Boolean(stored[config.connectorId]),
      endpoint: settings.mcpEndpoint || config.defaultEndpoint,
      endpointPresets: config.endpointPresets,
      auth,
    };
  }

  return payload;
}

module.exports = {
  DEFAULT_IB_MCP_ENDPOINT,
  buildBrokerMcpPromptContext,
  buildConnectorsPayload,
  buildIbkrMcpPromptContext,
  createIbkrMcpBridgeWorkspace,
  formatBrokerMcpSnapshotContext,
  formatIbkrMcpSnapshotContext,
};
