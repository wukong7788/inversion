const http = require("http");
const {
  PERMITTED_ORDER_TOOL_NAMES,
  categorizeMcpTool,
  isOrderPlacementTool,
  isPermittedMcpTool,
  isReadOnlyMcpTool,
  maskAccountId,
} = require("./ib-mcp-policy");
const {
  DEFAULT_MCP_ENDPOINT,
  createFetchWithTimeout,
  normalizePositionRow,
  parseSseOrJson,
} = require("./ib-mcp-normalize");
const { createIbMcpOAuth } = require("./ib-mcp-oauth");
const { createIbMcpRpcClient } = require("./ib-mcp-rpc");
const { createIbMcpSnapshotRunner } = require("./ib-mcp-snapshot");
const { createIbMcpBridgeServer } = require("./ib-mcp-bridge-server");

/**
 * Creates an IBKR MCP client coordinating OAuth, JSON-RPC tool discovery/execution,
 * read-only portfolio snapshots, and the local loopback MCP bridge server.
 */
function createIbMcpClient({
  settingsStore,
  openExternal,
  fetchImpl = globalThis.fetch,
  createHttpServer = http.createServer,
  appendLog = () => {},
  minOAuthTimeoutSec,
  minRpcTimeoutSec,
  retryDelayMs,
}) {
  const fetchWithTimeout = createFetchWithTimeout(fetchImpl);
  let cleanupBridgeAndCache = () => {};

  const oauth = createIbMcpOAuth({
    settingsStore,
    openExternal,
    fetchWithTimeout,
    createHttpServer,
    appendLog,
    onBeforeDisconnect: () => cleanupBridgeAndCache(),
    ...(minOAuthTimeoutSec !== undefined ? { minOAuthTimeoutSec } : {}),
    ...(retryDelayMs !== undefined ? { retryDelayMs } : {}),
  });

  const rpcClient = createIbMcpRpcClient({
    fetchWithTimeout,
    getValidAccessToken: oauth.getValidAccessToken,
    ...(minRpcTimeoutSec !== undefined ? { minRpcTimeoutSec } : {}),
  });

  const snapshotRunner = createIbMcpSnapshotRunner({
    settingsStore,
    getValidAccessToken: oauth.getValidAccessToken,
    openSessionAndListTools: rpcClient.openSessionAndListTools,
    callTool: rpcClient.callTool,
    appendLog,
  });

  const bridgeServer = createIbMcpBridgeServer({
    createHttpServer,
    listBridgeTools: rpcClient.listBridgeTools,
    callPermittedTool: rpcClient.callPermittedTool,
    appendLog,
  });

  cleanupBridgeAndCache = () => {
    bridgeServer.cleanupBridge();
    rpcClient.clearToolCatalogCache();
  };

  function stopMcpBridge() {
    cleanupBridgeAndCache();
    return { stopped: true };
  }

  function cleanup() {
    oauth.cleanupAuth();
    cleanupBridgeAndCache();
  }

  return {
    authorize: oauth.authorize,
    callPermittedTool: rpcClient.callPermittedTool,
    callReadOnlyTool: rpcClient.callReadOnlyTool,
    cleanup,
    disconnect: oauth.disconnect,
    discoverOAuthMetadata: oauth.discoverOAuthMetadata,
    ensureMcpBridge: bridgeServer.ensureMcpBridge,
    openMcpBridgeTurn: bridgeServer.openMcpBridgeTurn,
    getAuthStatus: () => settingsStore.publicIbMcpAuth(),
    listBridgeTools: rpcClient.listBridgeTools,
    listReadOnlyTools: rpcClient.listReadOnlyTools,
    run: snapshotRunner.run,
    stopMcpBridge,
  };
}

module.exports = {
  DEFAULT_MCP_ENDPOINT,
  PERMITTED_ORDER_TOOL_NAMES,
  categorizeMcpTool,
  createIbMcpClient,
  isOrderPlacementTool,
  isPermittedMcpTool,
  isReadOnlyMcpTool,
  maskAccountId,
  normalizePositionRow,
  parseSseOrJson,
};
