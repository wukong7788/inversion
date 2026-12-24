const {
  categorizeMcpTool,
  isAgentOrderReviewTool,
  isOrderPlacementTool,
  isPermittedMcpTool,
  isReadOnlyMcpTool,
  isSafeReadOnlySnapshotTool,
  maskAccountId,
  selectAccountId,
  validateToolArgsAgainstAllowlist,
} = require("./ib-mcp-policy");
const {
  DEFAULT_HTTP_TIMEOUT_SEC,
  DEFAULT_MCP_ENDPOINT,
  assertSafeWebUrl,
  parseEndpointHostPort,
  parseSseOrJson,
  resolveRemoteHttpTimeoutSec,
  unwrapMcpToolResult,
} = require("./ib-mcp-normalize");

const NON_SNAPSHOT_EXCLUDE = [
  /order/,
  /trade/,
  /place/,
  /cancel/,
  /modify/,
  /submit/,
  /preview/,
  /whatif/,
  /(?:^|_)pa_/,
  /portfolio_?analyst/,
  /allocation/,
  /performance/,
  /transaction/,
  /activity/,
  /statement/,
  /scanner/,
  /contract/,
  /market_?data/,
  /alert/,
  /watch/,
  /flex/,
  /fyi/,
];

const TOOL_CATALOG_TTL_MS = 5 * 60_000;

function findToolsByKeywords(tools, includePatterns, excludePatterns = []) {
  return tools.filter((tool) => {
    const hay = `${tool.name || ""} ${tool.description || ""}`.toLowerCase();
    const matched = includePatterns.some((re) => re.test(hay));
    const excluded = excludePatterns.some((re) => re.test(hay));
    return matched && !excluded;
  });
}

function buildToolArgs(tool, selectedAccountId) {
  const props = tool?.inputSchema?.properties || {};
  const args = {};
  for (const [key, propSchema] of Object.entries(props)) {
    if (
      selectedAccountId &&
      /^(account_?id|acct_?id|subaccount_?id|subaccount|account_?number|account|acct|id)$/i.test(key)
    ) {
      args[key] = selectedAccountId;
    } else if (
      selectedAccountId &&
      /^(account_?ids|acct_?ids|subaccount_?ids|accounts)$/i.test(key)
    ) {
      args[key] = propSchema?.type === "array" ? [selectedAccountId] : selectedAccountId;
    } else if (/^(page|page_?id)$/i.test(key)) {
      args[key] = propSchema?.type === "string" ? "0" : 0;
    }
  }
  return args;
}

function getMissingRequiredArgs(tool, args) {
  const required = Array.isArray(tool?.inputSchema?.required) ? tool.inputSchema.required : [];
  return required.filter((key) => args[key] === undefined);
}

/**
 * Creates the MCP JSON-RPC client, tool catalog cache, and policy-gated tool caller.
 */
function createIbMcpRpcClient({
  fetchWithTimeout,
  getValidAccessToken,
  minRpcTimeoutSec = DEFAULT_HTTP_TIMEOUT_SEC,
  providerLabel = "IBKR",
  defaultEndpoint = DEFAULT_MCP_ENDPOINT,
  policyMode = "ibkr_staging",
}) {
  let toolCatalogCache = null; // { endpoint, sessionId, rawTools, permittedTools, readOnlyTools, blockedTools, selectedAccountId, expiresAtMs }
  let rpcCallSeq = 100;

  async function mcpRequest(
    endpoint,
    accessToken,
    sessionId,
    payload,
    isNotification = false,
    timeoutSec = DEFAULT_HTTP_TIMEOUT_SEC,
    signal,
  ) {
    const effectiveTimeoutSec = resolveRemoteHttpTimeoutSec(timeoutSec, minRpcTimeoutSec);
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${accessToken}`,
    };
    if (sessionId) headers["Mcp-Session-Id"] = sessionId;

    const res = await fetchWithTimeout(
      endpoint,
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal,
      },
      effectiveTimeoutSec,
    );

    if (res.status === 401) {
      const err = new Error(`${providerLabel} MCP 授权已失效 (401)，请重新授权。`);
      err.code = "MCP_AUTH_REQUIRED";
      throw err;
    }
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`${providerLabel} MCP HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const nextSessionId = res.headers?.get?.("mcp-session-id") || sessionId || null;
    if (isNotification || res.status === 202) {
      return { sessionId: nextSessionId, data: null };
    }
    const contentType = res.headers?.get?.("content-type") || "";
    const text = await res.text();
    const rpc = parseSseOrJson(text, contentType);
    if (rpc?.error) {
      throw new Error(`${providerLabel} MCP error ${rpc.error.code ?? ""}: ${rpc.error.message ?? "Unknown"}`);
    }
    return { sessionId: nextSessionId, data: rpc?.result ?? rpc };
  }

  async function openSessionAndListTools(endpoint, accessToken, timeoutSec) {
    const init = await mcpRequest(
      endpoint,
      accessToken,
      null,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "inversion", version: "1.0.0" },
        },
      },
      false,
      timeoutSec,
    );
    const sessionId = init.sessionId;
    await mcpRequest(
      endpoint,
      accessToken,
      sessionId,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      true,
      timeoutSec,
    ).catch(() => {});

    const listed = await mcpRequest(
      endpoint,
      accessToken,
      sessionId,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      },
      false,
      timeoutSec,
    );
    const tools = Array.isArray(listed.data?.tools) ? listed.data.tools : [];
    return { sessionId, tools };
  }

  async function callToolRaw(endpoint, accessToken, sessionId, id, name, args = {}, timeoutSec, signal) {
    signal?.throwIfAborted();
    const res = await mcpRequest(
      endpoint,
      accessToken,
      sessionId,
      {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      },
      false,
      timeoutSec,
      signal,
    );
    return res.data;
  }

  async function callTool(endpoint, accessToken, sessionId, id, name, args = {}, timeoutSec) {
    const raw = await callToolRaw(endpoint, accessToken, sessionId, id, name, args, timeoutSec);
    const unwrapped = unwrapMcpToolResult(raw);
    if (raw?.isError) {
      const msg = typeof unwrapped === "string" ? unwrapped : JSON.stringify(unwrapped);
      throw new Error(`Tool ${name} returned error: ${msg.slice(0, 300)}`);
    }
    return unwrapped;
  }

  async function resolveSessionAndTools(endpoint, accessToken, settings = {}, { forceRefresh = false } = {}) {
    const timeoutSec = settings.timeoutSec;
    const allowlistRaw = String(settings.accountAllowlist || "").trim();
    const nowMs = Date.now();
    if (
      !forceRefresh &&
      toolCatalogCache &&
      toolCatalogCache.endpoint === endpoint &&
      toolCatalogCache.allowlistRaw === allowlistRaw &&
      toolCatalogCache.expiresAtMs > nowMs
    ) {
      return toolCatalogCache;
    }

    const { sessionId, tools: rawTools } = await openSessionAndListTools(
      endpoint,
      accessToken,
      timeoutSec,
    );

    const allowlistConfigured =
      allowlistRaw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean).length > 0;
    let selectedAccountId = null;

    if (allowlistConfigured) {
      const readOnlyAccountTools = rawTools.filter((t) => isSafeReadOnlySnapshotTool(t));
      const accountsTools = findToolsByKeywords(
        readOnlyAccountTools,
        [/(?:^|[_\s-])accounts?(?:$|[_\s-])/, /subaccounts/],
        [...NON_SNAPSHOT_EXCLUDE, /summary/, /ledger/, /position/, /holding/],
      );
      for (const accTool of accountsTools) {
        const accArgs = buildToolArgs(accTool, null);
        if (getMissingRequiredArgs(accTool, accArgs).length > 0) continue;
        try {
          const accountsRaw = await callTool(
            endpoint,
            accessToken,
            sessionId,
            ++rpcCallSeq,
            accTool.name,
            accArgs,
            timeoutSec,
          );
          selectedAccountId = selectAccountId(accountsRaw, allowlistRaw);
          if (selectedAccountId) break;
        } catch (err) {
          if (err?.code === "ALLOWLIST_REJECTED") throw err;
        }
      }
      if (!selectedAccountId) {
        const err = new Error(
          `Configured Account Allowlist could not be verified from ${providerLabel} MCP accounts.`,
        );
        err.code = "ALLOWLIST_REJECTED";
        throw err;
      }
    }

    const readOnlyTools = [];
    const permittedTools = [];
    const blockedTools = [];
    for (const tool of rawTools) {
      if (isReadOnlyMcpTool(tool)) {
        const item = {
          name: tool.name,
          description: tool.description || "",
          inputSchema: tool.inputSchema || { type: "object", properties: {} },
          category: categorizeMcpTool(tool.name, tool.description),
        };
        readOnlyTools.push(item);
        permittedTools.push(item);
      } else if (isOrderPlacementTool(tool, policyMode)) {
        permittedTools.push({
          name: tool.name,
          description: tool.description || "",
          inputSchema: tool.inputSchema || { type: "object", properties: {} },
          category: categorizeMcpTool(tool.name, tool.description),
        });
      } else if (tool?.name) {
        blockedTools.push(tool.name);
      }
    }

    toolCatalogCache = {
      endpoint,
      allowlistRaw,
      sessionId,
      rawTools,
      permittedTools,
      readOnlyTools,
      blockedTools,
      selectedAccountId,
      expiresAtMs: nowMs + TOOL_CATALOG_TTL_MS,
    };
    return toolCatalogCache;
  }

  async function listBridgeTools(settings = {}, { forceRefresh = false, allowOrders = false } = {}) {
    const endpoint = assertSafeWebUrl(settings.mcpEndpoint || defaultEndpoint, "MCP endpoint");
    const { host, port } = parseEndpointHostPort(endpoint);
    const timeoutSec = settings.timeoutSec;
    const nowIso = new Date().toISOString();
    const shouldAllowOrders = Boolean(allowOrders || settings.allowOrders);

    let auth;
    try {
      auth = await getValidAccessToken(endpoint, timeoutSec);
    } catch (error) {
      return {
        ok: false,
        provider: "mcp",
        authRequired: true,
        error: error instanceof Error ? error.message : String(error),
        endpoint,
        host,
        port,
        tools: [],
        blockedTools: [],
        timestamp: nowIso,
      };
    }

    try {
      const catalog = await resolveSessionAndTools(endpoint, auth.accessToken, settings, {
        forceRefresh,
      });
      const tools = shouldAllowOrders ? catalog.permittedTools : catalog.readOnlyTools;
      const blockedTools = shouldAllowOrders
        ? catalog.blockedTools
        : Array.from(
            new Set([
              ...catalog.blockedTools,
              ...catalog.permittedTools.filter((t) => !isReadOnlyMcpTool(t)).map((t) => t.name),
            ]),
          );
      return {
        ok: true,
        provider: "mcp",
        endpoint,
        host,
        port,
        tools,
        blockedTools,
        totalDiscovered: catalog.rawTools.length,
        accountId: catalog.selectedAccountId
          ? maskAccountId(catalog.selectedAccountId)
          : auth.maskedAccountId || "OAUTH",
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      toolCatalogCache = null;
      return {
        ok: false,
        provider: "mcp",
        authRequired: error?.code === "MCP_AUTH_REQUIRED",
        error: error instanceof Error ? error.message : String(error),
        endpoint,
        host,
        port,
        tools: [],
        blockedTools: [],
        timestamp: new Date().toISOString(),
      };
    }
  }

  async function listReadOnlyTools(settings = {}, options = {}) {
    return listBridgeTools(settings, { ...options, allowOrders: false });
  }

  async function callPermittedTool(
    toolName,
    args = {},
    settings = {},
    { allowOrders = false, signal } = {},
  ) {
    const cleanName = String(toolName || "").trim();
    const shouldAllowOrders = Boolean(allowOrders || settings.allowOrders);
    if (
      !cleanName ||
      !isPermittedMcpTool({ name: cleanName }, { allowOrders: shouldAllowOrders, policyMode })
    ) {
      const err = new Error(
        shouldAllowOrders
          ? `Blocked non-permitted ${providerLabel} MCP tool '${cleanName || "unknown"}': Inversion permits read-only and order execution tools only.`
          : `Blocked non-read-only ${providerLabel} MCP tool '${cleanName || "unknown"}': Inversion enforces strict read-only access.`,
      );
      err.code = "READ_ONLY_POLICY_VIOLATION";
      throw err;
    }

    const normalizedArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    validateToolArgsAgainstAllowlist(normalizedArgs, settings.accountAllowlist);

    const endpoint = assertSafeWebUrl(settings.mcpEndpoint || defaultEndpoint, "MCP endpoint");
    const timeoutSec = settings.timeoutSec;
    const auth = await getValidAccessToken(endpoint, timeoutSec);

    let catalog = await resolveSessionAndTools(endpoint, auth.accessToken, settings);
    let toolDef = catalog.rawTools.find((t) => t?.name === cleanName) || null;
    if (!toolDef) {
      catalog = await resolveSessionAndTools(endpoint, auth.accessToken, settings, {
        forceRefresh: true,
      });
      toolDef = catalog.rawTools.find((t) => t?.name === cleanName) || null;
    }

    if (toolDef && !isPermittedMcpTool(toolDef, { allowOrders: shouldAllowOrders, policyMode })) {
      const err = new Error(
        `Blocked ${providerLabel} MCP tool '${cleanName}': tool metadata indicates disallowed capability.`,
      );
      err.code = "READ_ONLY_POLICY_VIOLATION";
      throw err;
    }
    if (!toolDef) {
      throw new Error(`${providerLabel} MCP tool '${cleanName}' is not available in discovered server tools.`);
    }

    let rawResult;
    try {
      rawResult = await callToolRaw(
        endpoint,
        auth.accessToken,
        catalog.sessionId,
        ++rpcCallSeq,
        cleanName,
        normalizedArgs,
        timeoutSec,
        signal,
      );
    } catch (error) {
      if (error?.code === "MCP_AUTH_REQUIRED") {
        toolCatalogCache = null;
        throw error;
      }
      // Retry once on stale upstream MCP session
      if (/session|404|410|expired/i.test(error?.message || "")) {
        toolCatalogCache = null;
        // Staging/order execution may have succeeded upstream before an error reached the client.
        if (isAgentOrderReviewTool(cleanName, policyMode) || signal?.aborted) throw error;
        const freshAuth = await getValidAccessToken(endpoint, timeoutSec);
        const freshCatalog = await resolveSessionAndTools(endpoint, freshAuth.accessToken, settings, {
          forceRefresh: true,
        });
        rawResult = await callToolRaw(
          endpoint,
          freshAuth.accessToken,
          freshCatalog.sessionId,
          ++rpcCallSeq,
          cleanName,
          normalizedArgs,
          timeoutSec,
          signal,
        );
      } else {
        throw error;
      }
    }

    const unwrapped = unwrapMcpToolResult(rawResult);
    return {
      ok: !rawResult?.isError,
      toolName: cleanName,
      data: unwrapped,
      rawResult,
      error: rawResult?.isError
        ? typeof unwrapped === "string"
          ? unwrapped
          : JSON.stringify(unwrapped)
        : undefined,
      timestamp: new Date().toISOString(),
    };
  }

  async function callReadOnlyTool(toolName, args = {}, settings = {}) {
    return callPermittedTool(toolName, args, settings, { allowOrders: false });
  }

  function clearToolCatalogCache() {
    toolCatalogCache = null;
  }

  return {
    callPermittedTool,
    callReadOnlyTool,
    callTool,
    clearToolCatalogCache,
    listBridgeTools,
    listReadOnlyTools,
    openSessionAndListTools,
  };
}

module.exports = {
  NON_SNAPSHOT_EXCLUDE,
  buildToolArgs,
  createIbMcpRpcClient,
  findToolsByKeywords,
  getMissingRequiredArgs,
};
