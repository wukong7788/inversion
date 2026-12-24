const crypto = require("crypto");
const http = require("http");
const { isAgentOrderReviewTool, isReadOnlyMcpTool } = require("./ib-mcp-policy");

function writeJsonRpcResponse(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

/**
 * Manages the localhost loopback HTTP JSON-RPC MCP bridge exposed to local agent runtimes.
 */
function createIbMcpBridgeServer({
  createHttpServer = http.createServer,
  listBridgeTools,
  callPermittedTool,
  appendLog = () => {},
  providerId = "ibkr",
  providerLabel = "IBKR",
  policyMode = "ibkr_staging",
}) {
  let mcpBridgeServer = null;
  let mcpBridgeUrl = null;
  let mcpBridgeSettingsProvider = null;
  let mcpBridgeStartPromise = null;
  let mcpBridgeGeneration = 0;
  const turnRoutes = new Map();

  function cleanupBridge() {
    mcpBridgeGeneration += 1;
    mcpBridgeStartPromise = null;
    for (const turn of turnRoutes.values()) turn.controller.abort();
    turnRoutes.clear();
    mcpBridgeSettingsProvider = null;
    if (mcpBridgeServer) {
      try {
        if (typeof mcpBridgeServer.closeAllConnections === "function") {
          mcpBridgeServer.closeAllConnections();
        }
        mcpBridgeServer.close();
      } catch {
        // ignore close error
      }
      mcpBridgeServer = null;
      mcpBridgeUrl = null;
    }
  }

  async function ensureMcpBridge(settingsProvider) {
    if (settingsProvider !== undefined) {
      mcpBridgeSettingsProvider =
        typeof settingsProvider === "function" ? settingsProvider : () => settingsProvider || {};
    }

    if (mcpBridgeServer && mcpBridgeUrl) {
      return {
        url: mcpBridgeUrl,
        port: Number(new URL(mcpBridgeUrl).port),
      };
    }

    if (mcpBridgeStartPromise) {
      return await mcpBridgeStartPromise;
    }

    const startGeneration = mcpBridgeGeneration;
    const secret = crypto.randomBytes(24).toString("hex");
    const targetPath = `/mcp/${secret}`;
    let sessionSeq = 0;

    const server = createHttpServer(async (req, res) => {
      const reqPath = (req.url || "").split("?")[0];
      if (reqPath !== targetPath && !turnRoutes.has(reqPath)) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Not Found" }));
        return;
      }

      if (req.method === "GET") {
        res.writeHead(405, { Allow: "POST, DELETE" });
        res.end();
        return;
      }

      if (req.method === "DELETE") {
        res.writeHead(200);
        res.end();
        return;
      }

      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST, DELETE" });
        res.end();
        return;
      }

      let rawBody = "";
      let bodyBytes = 0;
      const MAX_BODY_BYTES = 1024 * 1024;
      req.on("data", (chunk) => {
        bodyBytes += chunk.length;
        if (bodyBytes <= MAX_BODY_BYTES) {
          rawBody += chunk.toString("utf8");
        }
      });

      req.on("end", async () => {
        if (bodyBytes > MAX_BODY_BYTES) {
          writeJsonRpcResponse(res, 413, {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32600, message: "Request body too large" },
          });
          return;
        }

        let rpc;
        try {
          rpc = JSON.parse(rawBody || "{}");
        } catch {
          writeJsonRpcResponse(res, 400, {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          });
          return;
        }

        if (!rpc || typeof rpc !== "object" || Array.isArray(rpc)) {
          writeJsonRpcResponse(res, 400, {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32600, message: "Invalid request" },
          });
          return;
        }
        const turn = turnRoutes.get(reqPath);
        if (startGeneration !== mcpBridgeGeneration || (reqPath !== targetPath && !turn)) {
          res.writeHead(404).end();
          return;
        }
        const id = rpc.id !== undefined ? rpc.id : null;
        const method = rpc.method;
        const params = rpc.params && typeof rpc.params === "object" ? rpc.params : {};
        const isNotification =
          rpc.id === undefined ||
          method === "notifications/initialized" ||
          String(method || "").startsWith("notifications/");

        if (isNotification) {
          res.writeHead(202);
          res.end();
          return;
        }

        try {
          const settingsProvider = turn?.settingsProvider ?? mcpBridgeSettingsProvider;
          const currentSettings = { ...settingsProvider?.(), allowOrders: false };
          const stageOrder = turn?.stageOrder === true;
          if (method === "server/discover") {
            writeJsonRpcResponse(res, 200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: "Method not found" },
            });
            return;
          }

          if (method === "initialize") {
            const bridgeSessionId = `${providerId}-${stageOrder ? "review" : "ro"}-${++sessionSeq}-${crypto.randomBytes(6).toString("hex")}`;
            const serverInfoName =
              providerId === "ibkr"
                ? stageOrder
                  ? "inversion-ibkr-order-review"
                  : "inversion-ibkr-readonly"
                : `inversion-${providerId}-${stageOrder ? "trading" : "readonly"}`;
            writeJsonRpcResponse(
              res,
              200,
              {
                jsonrpc: "2.0",
                id,
                result: {
                  protocolVersion: "2025-03-26",
                  capabilities: { tools: {} },
                  serverInfo: {
                    name: serverInfoName,
                    version: "1.0.0",
                  },
                },
              },
              { "Mcp-Session-Id": bridgeSessionId },
            );
            return;
          }

          if (method === "ping") {
            writeJsonRpcResponse(res, 200, { jsonrpc: "2.0", id, result: {} });
            return;
          }

          if (method === "prompts/list") {
            writeJsonRpcResponse(res, 200, { jsonrpc: "2.0", id, result: { prompts: [] } });
            return;
          }

          if (method === "resources/list") {
            writeJsonRpcResponse(res, 200, { jsonrpc: "2.0", id, result: { resources: [] } });
            return;
          }

          if (method === "tools/list") {
            const listed = await listBridgeTools(currentSettings, { allowOrders: stageOrder });
            if (!listed.ok) {
              writeJsonRpcResponse(res, 200, {
                jsonrpc: "2.0",
                id,
                error: {
                  code: -32001,
                  message: listed.error || `Unable to list ${providerLabel} MCP tools.`,
                },
              });
              return;
            }
            writeJsonRpcResponse(res, 200, {
              jsonrpc: "2.0",
              id,
              result: {
                tools: listed.tools
                  .filter(
                    (tool) =>
                      isReadOnlyMcpTool(tool) ||
                      (stageOrder && isAgentOrderReviewTool(tool, policyMode)),
                  )
                  .map((tool) => ({
                    name: tool.name,
                    description: tool.description || "",
                    inputSchema: tool.inputSchema || { type: "object", properties: {} },
                  })),
              },
            });
            return;
          }

          if (method === "tools/call") {
            const toolName = String(params.name || "").trim();
            const toolArgs =
              params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
                ? params.arguments
                : {};
            appendLog(`[electron] ${providerLabel} MCP bridge tools/call: ${toolName}`);
            const canStage = stageOrder && isAgentOrderReviewTool(toolName, policyMode);
            const callRes = await callPermittedTool(toolName, toolArgs, currentSettings, {
              allowOrders: canStage,
              signal: canStage ? turn.controller.signal : undefined,
            });
            const resultPayload =
              callRes.rawResult && typeof callRes.rawResult === "object"
                ? callRes.rawResult
                : {
                    content: [
                      {
                        type: "text",
                        text:
                          typeof callRes.data === "string"
                            ? callRes.data
                            : JSON.stringify(callRes.data ?? null),
                      },
                    ],
                  };
            writeJsonRpcResponse(res, 200, {
              jsonrpc: "2.0",
              id,
              result: resultPayload,
            });
            return;
          }

          writeJsonRpcResponse(res, 200, {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Unsupported MCP method: ${method}` },
          });
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          appendLog(`[electron] ${providerLabel} MCP bridge error (${method}): ${msg}`);
          if (method === "tools/call") {
            writeJsonRpcResponse(res, 200, {
              jsonrpc: "2.0",
              id,
              result: {
                isError: true,
                content: [{ type: "text", text: msg }],
              },
            });
          } else {
            writeJsonRpcResponse(res, 200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32000, message: msg },
            });
          }
        }
      });
    });

    mcpBridgeStartPromise = new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        if (startGeneration !== mcpBridgeGeneration) {
          try {
            server.close();
          } catch {
            // ignore stale close error
          }
          reject(new Error(`${providerLabel} MCP bridge startup was cancelled.`));
          return;
        }
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        mcpBridgeServer = server;
        mcpBridgeUrl = `http://127.0.0.1:${port}${targetPath}`;
        appendLog(`[electron] Started ${providerLabel} MCP bridge on 127.0.0.1:${port}`);
        resolve({ url: mcpBridgeUrl, port });
      });
    }).finally(() => {
      if (startGeneration === mcpBridgeGeneration) {
        mcpBridgeStartPromise = null;
      }
    });

    return await mcpBridgeStartPromise;
  }

  async function openMcpBridgeTurn(settingsProvider, { stageOrder = false } = {}) {
    const generation = mcpBridgeGeneration;
    const { port } = await ensureMcpBridge();
    if (generation !== mcpBridgeGeneration) throw new Error(`${providerLabel} MCP bridge was closed.`);
    const turnPath = `/mcp/${crypto.randomBytes(24).toString("hex")}`;
    const controller = new AbortController();
    turnRoutes.set(turnPath, { settingsProvider, stageOrder, controller });
    return {
      url: `http://127.0.0.1:${port}${turnPath}`,
      release: () => {
        turnRoutes.delete(turnPath);
        controller.abort();
      },
    };
  }

  return {
    cleanupBridge,
    ensureMcpBridge,
    openMcpBridgeTurn,
  };
}

module.exports = {
  createIbMcpBridgeServer,
};
