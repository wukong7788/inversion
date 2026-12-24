const { createIbMcpClient } = require("./ib-mcp-client");
const { getBrokerMcpConfig, listBrokerMcpConfigs } = require("./broker-mcp-registry");

/**
 * Coordinates remote OAuth 2.1 MCP clients across IBKR (delegated to ibManager),
 * Longbridge, and Robinhood using isolated encrypted credentials and per-broker policies.
 */
function createBrokerMcpManager({
  ibManager = null,
  settingsStore,
  shell = null,
  fetchImpl = globalThis.fetch,
  appendLog = () => {},
}) {
  const clients = new Map();

  for (const config of listBrokerMcpConfigs()) {
    if (config.id === "ibkr") continue;
    clients.set(
      config.id,
      createIbMcpClient({
        settingsStore,
        openExternal: (url) => (shell ? shell.openExternal(url) : Promise.resolve()),
        fetchImpl,
        appendLog,
        providerId: config.id,
        providerLabel: config.providerLabel,
        defaultEndpoint: config.defaultEndpoint,
        defaultScope: config.defaultScope,
        policyMode: config.orderPolicyMode,
        readAuth: () => settingsStore.readBrokerMcpAuth(config.id),
        saveAuth: (payload) => settingsStore.saveBrokerMcpAuth(config.id, payload),
        clearAuth: () => settingsStore.clearBrokerMcpAuth(config.id),
        publicAuth: () => settingsStore.publicBrokerMcpAuth(config.id),
      }),
    );
  }

  function requireConfig(brokerId) {
    const config = getBrokerMcpConfig(brokerId);
    if (!config) {
      throw new Error(`Unsupported broker MCP provider: ${brokerId}`);
    }
    return config;
  }

  function getSettings(brokerId) {
    const config = requireConfig(brokerId);
    if (config.id === "ibkr") {
      return settingsStore.readIbSettings();
    }
    return settingsStore.readBrokerMcpSettings(config.id);
  }

  function saveSettings(brokerId, patch = {}) {
    const config = requireConfig(brokerId);
    const prev = getSettings(config.id);
    const next =
      config.id === "ibkr"
        ? settingsStore.saveIbSettings(patch)
        : settingsStore.saveBrokerMcpSettings(config.id, patch);
    if (
      prev.mcpEndpoint !== next.mcpEndpoint ||
      prev.accountAllowlist !== next.accountAllowlist
    ) {
      stopMcpBridge(config.id);
    }
    return next;
  }

  async function getAuthStatus(brokerId) {
    const config = requireConfig(brokerId);
    if (config.id === "ibkr") {
      return ibManager?.getMcpAuthStatus
        ? await ibManager.getMcpAuthStatus()
        : await settingsStore.publicIbMcpAuth();
    }
    return await clients.get(config.id).getAuthStatus();
  }

  async function authorize(brokerId) {
    const config = requireConfig(brokerId);
    const settings = getSettings(config.id);
    if (config.id === "ibkr") {
      if (!ibManager?.authorizeMcp) {
        return { ok: false, error: "IBKR MCP OAuth client is not initialized." };
      }
      return await ibManager.authorizeMcp(settings);
    }
    return await clients.get(config.id).authorize(settings);
  }

  async function disconnect(brokerId) {
    const config = requireConfig(brokerId);
    if (config.id === "ibkr") {
      if (!ibManager?.disconnectMcp) {
        return { ok: true, auth: await getAuthStatus("ibkr") };
      }
      return await ibManager.disconnectMcp();
    }
    return await clients.get(config.id).disconnect();
  }

  async function testConnection(brokerId) {
    const config = requireConfig(brokerId);
    const settings = getSettings(config.id);
    if (config.id === "ibkr") {
      if (!ibManager?.run) {
        return { ok: false, error: "IBKR manager is not initialized." };
      }
      return await ibManager.run("status", settings);
    }
    return await clients.get(config.id).run("status", settings);
  }

  async function listTools(brokerId, options = {}) {
    const config = requireConfig(brokerId);
    const settings = getSettings(config.id);
    if (config.id === "ibkr") {
      if (!ibManager?.listMcpTools) {
        return {
          ok: false,
          provider: "mcp",
          authRequired: true,
          error: "IBKR MCP client is not initialized.",
          tools: [],
          blockedTools: [],
        };
      }
      return await ibManager.listMcpTools(settings, options);
    }
    const client = clients.get(config.id);
    const allowOrders = Boolean(options?.allowOrders ?? true);
    return allowOrders
      ? await client.listBridgeTools(settings, { ...options, allowOrders: true })
      : await client.listReadOnlyTools(settings, options);
  }

  async function openMcpBridgeTurn(brokerId, settingsProvider, options = {}) {
    const config = requireConfig(brokerId);
    if (config.id === "ibkr") {
      if (!ibManager?.openMcpBridgeTurn) return null;
      return await ibManager.openMcpBridgeTurn(
        settingsProvider || (() => getSettings("ibkr")),
        options,
      );
    }
    const client = clients.get(config.id);
    return await client.openMcpBridgeTurn(
      settingsProvider || (() => getSettings(config.id)),
      options,
    );
  }

  function stopMcpBridge(brokerId) {
    if (!brokerId) {
      ibManager?.stopMcpBridge?.();
      for (const client of clients.values()) client.stopMcpBridge();
      return { stopped: true };
    }
    const config = requireConfig(brokerId);
    if (config.id === "ibkr") {
      return ibManager?.stopMcpBridge ? ibManager.stopMcpBridge() : { stopped: true };
    }
    return clients.get(config.id).stopMcpBridge();
  }

  async function listAllStatuses() {
    const results = [];
    for (const config of listBrokerMcpConfigs()) {
      const settings = getSettings(config.id);
      const auth = await getAuthStatus(config.id);
      results.push({
        id: config.id,
        connectorId: config.connectorId,
        displayName: config.displayName,
        defaultEndpoint: config.defaultEndpoint,
        endpointPresets: config.endpointPresets,
        settings,
        auth,
      });
    }
    return results;
  }

  function cleanup() {
    for (const client of clients.values()) {
      client.cleanup();
    }
  }

  return {
    authorize,
    cleanup,
    disconnect,
    getAuthStatus,
    getSettings,
    listAllStatuses,
    listTools,
    openMcpBridgeTurn,
    saveSettings,
    stopMcpBridge,
    testConnection,
  };
}

module.exports = { createBrokerMcpManager };
