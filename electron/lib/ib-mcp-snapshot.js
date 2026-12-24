const { isSafeReadOnlySnapshotTool, maskAccountId, selectAccountId } = require("./ib-mcp-policy");
const {
  DEFAULT_MCP_ENDPOINT,
  assertSafeWebUrl,
  extractAccountObject,
  extractPositionsList,
  flattenPositionObject,
  hasAllSummaryFields,
  hasSummaryFields,
  mergeSummaryFields,
  normalizePositionRow,
  parseEndpointHostPort,
  summarizePayloadShape,
  toStringAmount,
} = require("./ib-mcp-normalize");
const {
  NON_SNAPSHOT_EXCLUDE,
  buildToolArgs,
  findToolsByKeywords,
  getMissingRequiredArgs,
} = require("./ib-mcp-rpc");

function scoreSummaryTool(tool) {
  const hay = `${tool.name || ""} ${tool.description || ""}`.toLowerCase();
  if (/summary/.test(hay)) return 5;
  if (/ledger|balance/.test(hay)) return 4;
  if (/portfolio/.test(hay) && !/position|holding/.test(hay)) return 2;
  return 1;
}

function scorePositionTool(tool) {
  const hay = `${tool.name || ""} ${tool.description || ""}`.toLowerCase();
  if (/position/.test(hay)) return 5;
  if (/holding/.test(hay)) return 4;
  if (/portfolio/.test(hay) && !/summary|ledger|balance/.test(hay)) return 2;
  return 1;
}

/**
 * Creates the read-only IBKR MCP account status and portfolio snapshot runner.
 */
function createIbMcpSnapshotRunner({
  settingsStore,
  getValidAccessToken,
  openSessionAndListTools,
  callTool,
  appendLog = () => {},
  providerLabel = "IBKR",
  defaultEndpoint = DEFAULT_MCP_ENDPOINT,
  saveAuth = (payload) => settingsStore.saveIbMcpAuth(payload),
}) {
  async function run(command, settings = {}) {
    const endpoint = assertSafeWebUrl(settings.mcpEndpoint || defaultEndpoint, "MCP endpoint");
    const { host, port } = parseEndpointHostPort(endpoint);
    const env = settings.environment || "paper";
    const timeoutSec = settings.timeoutSec;
    const allowlistConfigured =
      String(settings.accountAllowlist || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean).length > 0;
    const nowIso = new Date().toISOString();

    let auth;
    try {
      auth = await getValidAccessToken(endpoint, timeoutSec);
    } catch (error) {
      return {
        ok: false,
        provider: "mcp",
        authRequired: true,
        error: error instanceof Error ? error.message : String(error),
        connection: {
          env,
          host,
          port,
          clientId: 0,
          connected: false,
          timestamp: nowIso,
        },
      };
    }

    try {
      const { sessionId, tools } = await openSessionAndListTools(endpoint, auth.accessToken, timeoutSec);
      const toolNames = tools.map((t) => t.name);
      appendLog(`[electron] ${providerLabel} MCP tools discovered (${toolNames.length}): ${toolNames.join(", ")}`);

      const readOnlyTools = tools.filter((t) => isSafeReadOnlySnapshotTool(t));
      const accountsTools = findToolsByKeywords(
        readOnlyTools,
        [/(?:^|[_\s-])accounts?(?:$|[_\s-])/, /subaccounts/],
        [...NON_SNAPSHOT_EXCLUDE, /summary/, /ledger/, /position/, /holding/],
      );
      let selectedAccountId = null;
      const warnings = [];
      for (const accTool of accountsTools) {
        const accArgs = buildToolArgs(accTool, null);
        const missingAcc = getMissingRequiredArgs(accTool, accArgs);
        if (missingAcc.length > 0) continue;
        try {
          const accountsRaw = await callTool(
            endpoint,
            auth.accessToken,
            sessionId,
            3,
            accTool.name,
            accArgs,
            timeoutSec,
          );
          selectedAccountId = selectAccountId(accountsRaw, settings.accountAllowlist);
          if (selectedAccountId) break;
        } catch (err) {
          if (err?.code === "ALLOWLIST_REJECTED") throw err;
          appendLog(`[electron] IBKR MCP accounts tool ${accTool.name} failed: ${err.message}`);
        }
      }

      if (command === "status" && allowlistConfigured && !selectedAccountId) {
        throw new Error("Configured Account Allowlist could not be verified from IBKR MCP accounts.");
      }

      const masked = selectedAccountId ? maskAccountId(selectedAccountId) : auth.maskedAccountId || "OAUTH";
      if (selectedAccountId && auth.maskedAccountId !== masked) {
        await saveAuth({ ...auth, maskedAccountId: masked });
      }

      if (command === "status") {
        return {
          ok: true,
          provider: "mcp",
          toolsDiscovered: toolNames,
          connection: {
            env,
            host,
            port,
            clientId: 0,
            accountId: masked,
            connected: true,
            timestamp: new Date().toISOString(),
          },
        };
      }

      const summaryTools = findToolsByKeywords(
        readOnlyTools,
        [/summary/, /balance/, /ledger/, /portfolio/, /account/],
        [...NON_SNAPSHOT_EXCLUDE, /position/, /holding/, /^(get|list)_accounts$/],
      ).sort((a, b) => scoreSummaryTool(b) - scoreSummaryTool(a));
      const positionTools = findToolsByKeywords(
        readOnlyTools,
        [/position/, /holding/, /portfolio/],
        [...NON_SNAPSHOT_EXCLUDE, /summary/, /ledger/, /balance/, /^(get|list)_accounts$/],
      ).sort((a, b) => scorePositionTool(b) - scorePositionTool(a));

      const mergedSummary = {};
      let hasAnySummary = false;
      let rawPositions = null;
      let callSeq = 10;
      const candidateNotes = [];

      for (const tool of summaryTools) {
        const toolArgs = buildToolArgs(tool, selectedAccountId);
        const missing = getMissingRequiredArgs(tool, toolArgs);
        if (missing.length > 0) {
          candidateNotes.push(`summary:${tool.name} skipped(missing:${missing.join(",")})`);
          appendLog(`[electron] IBKR MCP skipping ${tool.name}, missing required: ${missing.join(",")}`);
          continue;
        }
        try {
          const payload = await callTool(
            endpoint,
            auth.accessToken,
            sessionId,
            callSeq++,
            tool.name,
            toolArgs,
            timeoutSec,
          );
          if (payload && !selectedAccountId) {
            selectedAccountId = selectAccountId(payload, settings.accountAllowlist);
          }
          const shape = summarizePayloadShape(payload);
          candidateNotes.push(`summary:${tool.name}->${shape}`);
          appendLog(`[electron] IBKR MCP summary candidate ${tool.name} -> ${shape}`);

          const extracted = extractAccountObject(payload);
          if (extracted && hasSummaryFields(extracted)) {
            if (mergeSummaryFields(mergedSummary, extracted)) {
              hasAnySummary = true;
            }
            if (hasAllSummaryFields(mergedSummary)) {
              break;
            }
          }
        } catch (err) {
          if (err?.code === "ALLOWLIST_REJECTED") throw err;
          const msg = `${tool.name}: ${err.message}`;
          warnings.push(msg);
          appendLog(`[electron] IBKR MCP summary tool ${msg}`);
        }
      }

      if (allowlistConfigured && !selectedAccountId) {
        throw new Error("Configured Account Allowlist could not be verified from IBKR MCP response.");
      }

      for (const tool of positionTools) {
        const schemaProps = Object.keys(tool?.inputSchema?.properties || {}).join(",");
        const toolArgs = buildToolArgs(tool, selectedAccountId);
        const missing = getMissingRequiredArgs(tool, toolArgs);
        if (missing.length > 0) {
          candidateNotes.push(
            `position:${tool.name}(schema:${schemaProps}) skipped(missing:${missing.join(",")})`,
          );
          appendLog(`[electron] IBKR MCP skipping ${tool.name}, missing required: ${missing.join(",")}`);
          continue;
        }
        try {
          let payload = await callTool(
            endpoint,
            auth.accessToken,
            sessionId,
            callSeq++,
            tool.name,
            toolArgs,
            timeoutSec,
          );
          let list = extractPositionsList(payload);
          if (list.length === 0 && Object.prototype.hasOwnProperty.call(toolArgs, "page")) {
            const pageOneArgs = {
              ...toolArgs,
              page: typeof toolArgs.page === "string" ? "1" : 1,
            };
            payload = await callTool(
              endpoint,
              auth.accessToken,
              sessionId,
              callSeq++,
              tool.name,
              pageOneArgs,
              timeoutSec,
            ).catch(() => payload);
            list = extractPositionsList(payload);
          }
          const shape = summarizePayloadShape(payload);
          candidateNotes.push(
            `position:${tool.name}(args:${Object.keys(toolArgs).join(",")};schema:${schemaProps})->${list.length} items(${shape})`,
          );
          appendLog(
            `[electron] IBKR MCP position candidate ${tool.name} -> ${list.length} items (${shape})`,
          );
          if (list.length > 0 || rawPositions === null) {
            rawPositions = list;
            if (list.length > 0) break;
          }
        } catch (err) {
          const msg = `${tool.name}: ${err.message}`;
          warnings.push(msg);
          appendLog(`[electron] IBKR MCP position tool ${msg}`);
        }
      }

      if (!hasAnySummary && !rawPositions) {
        return {
          ok: false,
          provider: "mcp",
          toolsDiscovered: toolNames,
          warnings,
          error: `Connected to IBKR MCP (${toolNames.length} tools: ${toolNames.join(", ") || "none"}), but no compatible read-only account/position payload was returned.${warnings.length ? ` Details: ${warnings.join(" | ")}` : ""}`,
          connection: {
            env,
            host,
            port,
            clientId: 0,
            accountId: masked,
            connected: true,
            timestamp: new Date().toISOString(),
          },
        };
      }

      const netLiqStr = hasAnySummary
        ? toStringAmount(mergedSummary.netLiquidation, "--")
        : "--";
      const navNum = Number.parseFloat(netLiqStr) || 0;
      const positions = (rawPositions || [])
        .map((row) => normalizePositionRow(row, navNum))
        .filter(Boolean);
      if (rawPositions && rawPositions.length > 0 && rawPositions[0] && typeof rawPositions[0] === "object") {
        appendLog(
          `[electron] IBKR MCP position sample keys: ${Object.keys(flattenPositionObject(rawPositions[0])).join(",")}`,
        );
      }

      if (!hasAnySummary) {
        warnings.push(
          `Account summary fields were not returned by MCP tools (${toolNames.join(", ")}). Missing balances are omitted rather than shown as 0.`,
        );
      } else if (!hasAllSummaryFields(mergedSummary) || positions.length === 0) {
        const droppedKeys =
          rawPositions && rawPositions.length > 0 && positions.length === 0 && rawPositions[0]
            ? ` | droppedSampleKeys(${Object.keys(rawPositions[0]).slice(0, 15).join(",")})`
            : "";
        warnings.push(
          `MCP tools discovered: ${toolNames.join(", ") || "none"} | acctResolved=${Boolean(selectedAccountId)}${candidateNotes.length ? ` | Tried: ${candidateNotes.join("; ")}` : ""}${droppedKeys}`,
        );
      }

      return {
        ok: true,
        provider: "mcp",
        toolsDiscovered: toolNames,
        ...(warnings.length > 0 ? { warnings } : {}),
        connection: {
          env,
          host,
          port,
          clientId: 0,
          accountId: selectedAccountId ? maskAccountId(selectedAccountId) : masked,
          connected: true,
          timestamp: new Date().toISOString(),
        },
        ...(hasAnySummary
          ? {
              account: {
                netLiquidation: netLiqStr,
                totalCashValue: toStringAmount(mergedSummary.totalCashValue, "--"),
                availableFunds: toStringAmount(mergedSummary.availableFunds, "--"),
                buyingPower: toStringAmount(mergedSummary.buyingPower, "--"),
                grossPositionValue: toStringAmount(mergedSummary.grossPositionValue, "--"),
                excessLiquidity: toStringAmount(mergedSummary.excessLiquidity, "--"),
                currency: String(mergedSummary.currency || "USD"),
              },
            }
          : {}),
        positions,
      };
    } catch (error) {
      return {
        ok: false,
        provider: "mcp",
        authRequired: error?.code === "MCP_AUTH_REQUIRED",
        error: error instanceof Error ? error.message : String(error),
        connection: {
          env,
          host,
          port,
          clientId: 0,
          accountId: auth.maskedAccountId || "OAUTH",
          connected: false,
          timestamp: new Date().toISOString(),
        },
      };
    }
  }

  return { run };
}

module.exports = {
  createIbMcpSnapshotRunner,
  scorePositionTool,
  scoreSummaryTool,
};
