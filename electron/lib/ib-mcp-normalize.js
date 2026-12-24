const { pickField } = require("./ib-mcp-policy");

const DEFAULT_MCP_ENDPOINT = "https://api.ibkr.com/v1/api/mcp-public";
const DEFAULT_HTTP_TIMEOUT_SEC = 20;

/**
 * Extracts host and port from an MCP endpoint URL for connection diagnostics.
 * @param {string} endpoint
 * @returns {{ host: string, port: number }}
 */
function parseEndpointHostPort(endpoint) {
  try {
    const parsed = new URL(endpoint);
    return {
      host: parsed.hostname || String(endpoint || "api.ibkr.com"),
      port: parsed.port ? Number(parsed.port) : parsed.protocol === "http:" ? 80 : 443,
    };
  } catch {
    return { host: String(endpoint || "api.ibkr.com"), port: 443 };
  }
}

function isLoopbackHost(hostname) {
  const clean = String(hostname || "").trim().toLowerCase();
  return (
    clean === "127.0.0.1" ||
    clean === "localhost" ||
    clean === "[::1]" ||
    clean === "::1" ||
    clean === "0.0.0.0" ||
    clean.startsWith("127.") ||
    clean.startsWith("169.254.")
  );
}

/**
 * Enforces HTTPS for remote URLs while optionally allowing HTTP strictly on loopback addresses.
 * @param {string} rawUrl
 * @param {string} [label]
 * @param {{ allowLocalHttp?: boolean }} [options]
 * @returns {string}
 */
function assertSafeWebUrl(rawUrl, label = "URL", { allowLocalHttp = true } = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid ${label}: ${rawUrl}`);
  }
  const loopback = isLoopbackHost(parsed.hostname);
  if (!allowLocalHttp) {
    if (parsed.protocol !== "https:") {
      throw new Error(`Unsafe ${label} protocol (${parsed.protocol}); HTTPS is required.`);
    }
    if (loopback) {
      throw new Error(`Unsafe ${label} host (${parsed.hostname}); loopback hosts are blocked for remote OAuth.`);
    }
  } else {
    const isAllowedLocalHttp = parsed.protocol === "http:" && loopback;
    if (parsed.protocol !== "https:" && !isAllowedLocalHttp) {
      throw new Error(`Unsafe ${label} protocol (${parsed.protocol}); HTTPS is required.`);
    }
  }
  const normalized = parsed.toString();
  return parsed.pathname === "/" ? normalized.replace(/\/+$/, "") : normalized;
}

function normalizeTimeoutMs(timeoutSec) {
  const numeric = Number(timeoutSec);
  const boundedSec =
    Number.isFinite(numeric) && numeric > 0 ? Math.min(numeric, 120) : DEFAULT_HTTP_TIMEOUT_SEC;
  return Math.round(boundedSec * 1000);
}

/**
 * Resolves the HTTP timeout for remote IBKR MCP/OAuth requests, enforcing a safe lower bound
 * so low local Gateway socket timeouts (e.g. 10s) do not prematurely abort proxied HTTPS calls.
 * @param {number|string|undefined} timeoutSec
 * @param {number} [minSec]
 * @returns {number}
 */
function resolveRemoteHttpTimeoutSec(timeoutSec, minSec = DEFAULT_HTTP_TIMEOUT_SEC) {
  const numeric = Number(timeoutSec);
  const rawMin = Number(minSec);
  const floor =
    Number.isFinite(rawMin) && rawMin >= 0 ? Math.min(rawMin, 120) : DEFAULT_HTTP_TIMEOUT_SEC;
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.min(Math.max(numeric, floor), 120);
  }
  return Math.max(DEFAULT_HTTP_TIMEOUT_SEC, floor);
}

/**
 * Formats an HTTP method + origin + pathname without query params/hash for safe diagnostics.
 * @param {string|URL} url
 * @param {string} [method]
 * @returns {string}
 */
function formatFetchTarget(url, method = "GET") {
  const normalizedMethod = String(method || "GET").toUpperCase();
  try {
    const parsed = new URL(String(url));
    return `${normalizedMethod} ${parsed.origin}${parsed.pathname}`;
  } catch {
    return `${normalizedMethod} request`;
  }
}

/**
 * Creates a bounded-timeout fetch wrapper that respects external AbortSignals.
 * @param {typeof globalThis.fetch} fetchImpl
 */
function createFetchWithTimeout(fetchImpl = globalThis.fetch) {
  return async function fetchWithTimeout(url, options = {}, timeoutSec = DEFAULT_HTTP_TIMEOUT_SEC) {
    const timeoutMs = normalizeTimeoutMs(timeoutSec);
    const controller = new AbortController();
    const externalSignal = options.signal;
    const abortFromCaller = () => controller.abort(externalSignal.reason);
    if (externalSignal?.aborted) {
      abortFromCaller();
    } else if (externalSignal) {
      externalSignal.addEventListener("abort", abortFromCaller, { once: true });
    }
    let timedOut = false;
    let timeoutError = null;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutError = new Error(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s (${formatFetchTarget(url, options.method)})`,
      );
      timeoutError.code = "HTTP_TIMEOUT";
      controller.abort(timeoutError);
    }, timeoutMs);
    try {
      return await fetchImpl(url, { ...options, signal: controller.signal });
    } catch (error) {
      if (timedOut && timeoutError && !externalSignal?.aborted) {
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", abortFromCaller);
    }
  };
}

/**
 * Parses an MCP HTTP response body encoded as either SSE (`text/event-stream`) or JSON.
 * @param {string} rawText
 * @param {string} [contentType]
 * @returns {any}
 */
function parseSseOrJson(rawText, contentType = "") {
  const trimmed = (rawText || "").trim();
  if (!trimmed) return null;
  if (
    contentType.includes("text/event-stream") ||
    trimmed.startsWith("event:") ||
    trimmed.startsWith("data:")
  ) {
    const blocks = trimmed.split(/\r?\n\r?\n/);
    const messages = [];
    for (const block of blocks) {
      const dataLines = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim());
      if (dataLines.length === 0) continue;
      const joined = dataLines.join("\n");
      if (joined === "[DONE]") continue;
      try {
        messages.push(JSON.parse(joined));
      } catch {
        // Ignore non-JSON SSE keepalives or comments.
      }
    }
    if (messages.length === 0) return null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (msg && typeof msg === "object" && (msg.result !== undefined || msg.error !== undefined)) {
        return msg;
      }
    }
    return messages[messages.length - 1] ?? null;
  }
  return JSON.parse(trimmed);
}

/**
 * Unwraps MCP `tools/call` structured or text content payloads.
 * @param {any} result
 * @returns {any}
 */
function unwrapMcpToolResult(result) {
  if (!result || typeof result !== "object") return result;
  if (result.structuredContent !== undefined) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  const textItems = content
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text.trim())
    .filter(Boolean);
  if (textItems.length === 0) return result;
  const parsedItems = [];
  for (const text of textItems) {
    try {
      parsedItems.push(JSON.parse(text));
    } catch {
      parsedItems.push(text);
    }
  }
  return parsedItems.length === 1 ? parsedItems[0] : parsedItems;
}

function normalizeNumericString(rawStr) {
  const trimmed = String(rawStr).trim();
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(trimmed)) {
    return trimmed.replace(/,/g, "");
  }
  return trimmed;
}

function toStringAmount(value, fallback = undefined) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "object") {
    if (value.amount !== undefined && value.amount !== null) {
      return normalizeNumericString(value.amount);
    }
    if (value.value !== undefined && value.value !== null) {
      return normalizeNumericString(value.value);
    }
    if (value.val !== undefined && value.val !== null) {
      return normalizeNumericString(value.val);
    }
    return fallback;
  }
  return normalizeNumericString(value);
}

const SUMMARY_FIELD_ALIASES = {
  netLiquidation: [
    "netLiquidation",
    "netliquidation",
    "netliquidationvalue",
    "net_liquidation",
    "net_liquidation_value",
    "nlv",
    "equity",
    "totalEquity",
    "nav",
  ],
  totalCashValue: [
    "totalCashValue",
    "totalcashvalue",
    "total_cash_value",
    "cashBalance",
    "cashbalance",
    "cash_balance",
    "settledCash",
    "settledcash",
    "settled_cash",
    "cash",
  ],
  availableFunds: [
    "availableFunds",
    "availablefunds",
    "available_funds",
    "fullAvailableFunds",
    "fullavailablefunds",
    "full_available_funds",
    "availableCash",
    "available_cash",
    "excessFunds",
  ],
  buyingPower: ["buyingPower", "buyingpower", "buying_power"],
  grossPositionValue: [
    "grossPositionValue",
    "grosspositionvalue",
    "gross_position_value",
    "stockMarketValue",
    "stockmarketvalue",
    "stock_market_value",
    "equityWithLoanValue",
    "equitywithloanvalue",
    "equity_with_loan_value",
    "positionsValue",
    "totalPositionsValue",
    "marketValue",
  ],
  excessLiquidity: [
    "excessLiquidity",
    "excessliquidity",
    "excess_liquidity",
    "fullExcessLiquidity",
    "fullexcessliquidity",
    "full_excess_liquidity",
  ],
  currency: ["currency", "baseCurrency", "base_currency", "ccy"],
};

const REQUIRED_SUMMARY_NUMERIC_KEYS = [
  "netLiquidation",
  "totalCashValue",
  "availableFunds",
  "buyingPower",
  "grossPositionValue",
  "excessLiquidity",
];

function hasSummaryFields(obj) {
  if (!obj || typeof obj !== "object") return false;
  return REQUIRED_SUMMARY_NUMERIC_KEYS.some(
    (key) => pickField(obj, SUMMARY_FIELD_ALIASES[key]) !== undefined,
  );
}

function mergeSummaryFields(target, source) {
  if (!source || typeof source !== "object") return false;
  let updated = false;
  for (const [canonicalKey, aliases] of Object.entries(SUMMARY_FIELD_ALIASES)) {
    const val = pickField(source, aliases);
    if (val === undefined || val === null || val === "") continue;
    if (canonicalKey === "currency") {
      if (!target.currency || target.currency === "BASE") {
        target.currency = String(val);
        updated = true;
      }
      continue;
    }
    if (target[canonicalKey] === undefined) {
      target[canonicalKey] = val;
      updated = true;
    }
  }
  return updated;
}

function hasAllSummaryFields(summary) {
  if (!summary || typeof summary !== "object") return false;
  return REQUIRED_SUMMARY_NUMERIC_KEYS.every((key) => summary[key] !== undefined);
}

function foldTagValueArray(items) {
  const folded = {};
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const tag = pickField(item, ["tag", "key", "name", "field", "metric"], "");
    const val = pickField(item, ["value", "amount", "val"]);
    if (tag && val !== undefined) {
      folded[String(tag)] = val;
      const ccy = pickField(item, ["currency", "ccy"]);
      if (ccy && !folded.currency) folded.currency = ccy;
    }
  }
  return Object.keys(folded).length > 0 ? folded : null;
}

function flattenPositionObject(rawInput) {
  if (!rawInput || typeof rawInput !== "object") return rawInput;
  const nested = {};
  for (const subKey of ["contract", "instrument", "security", "asset"]) {
    if (rawInput[subKey] && typeof rawInput[subKey] === "object" && !Array.isArray(rawInput[subKey])) {
      Object.assign(nested, rawInput[subKey]);
    }
  }
  return Object.keys(nested).length > 0 ? { ...nested, ...rawInput } : rawInput;
}

function pickNonZeroAmount(record, candidates, fallback = "--") {
  if (!record || typeof record !== "object") return fallback;
  const lowerMap = new Map(
    Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]),
  );
  for (const name of candidates) {
    const rawVal =
      record[name] !== undefined && record[name] !== null
        ? record[name]
        : lowerMap.get(name.toLowerCase());
    if (rawVal === undefined || rawVal === null || rawVal === "") continue;
    const str = toStringAmount(rawVal, "");
    const num = Number.parseFloat(str);
    if (Number.isFinite(num) && num !== 0) return str;
  }
  return fallback;
}

/**
 * Normalizes a heterogeneous IBKR MCP position record into Inversion's canonical shape.
 * @param {Record<string, any>} rawInput
 * @param {number} totalNavNum
 * @returns {Record<string, string>|null}
 */
function normalizePositionRow(rawInput, totalNavNum) {
  if (!rawInput || typeof rawInput !== "object") return null;
  const raw = flattenPositionObject(rawInput);
  const symbol = String(
    pickField(
      raw,
      [
        "symbol",
        "ticker",
        "tickerSymbol",
        "ticker_symbol",
        "contractDesc",
        "contract_desc",
        "contractDescription",
        "contract_description",
        "description",
        "localSymbol",
        "local_symbol",
        "securityName",
        "security_name",
        "underlyingSymbol",
        "underlying_symbol",
        "underlying",
        "name",
      ],
      "",
    ),
  ).trim();
  const conid = pickField(raw, ["conid", "con_id", "conId", "contractId", "contract_id"], "");
  const displaySymbol = symbol || (conid ? `CONID:${conid}` : "");
  if (!displaySymbol) return null;

  const marketValueStr = toStringAmount(
    pickField(
      raw,
      ["marketValue", "mktValue", "market_value", "mkt_value", "positionValue", "value"],
      "0",
    ),
    "0",
  );
  const mktValNum = Number.parseFloat(marketValueStr) || 0;
  let weight = toStringAmount(pickField(raw, ["weight", "portfolioWeight"], ""), "");
  if (!weight && totalNavNum > 0) {
    weight = (mktValNum / totalNavNum).toFixed(4);
  }

  return {
    symbol: displaySymbol,
    secType: String(pickField(raw, ["secType", "sec_type", "assetClass", "asset_class", "type"], "STK")),
    currency: String(pickField(raw, ["currency", "ccy"], "USD")),
    exchange: String(
      pickField(
        raw,
        ["exchange", "listingExchange", "listing_exchange", "listingExch", "exch", "exchg", "market", "venue"],
        "",
      ),
    ),
    primaryExchange: String(
      pickField(
        raw,
        [
          "primaryExchange",
          "primary_exchange",
          "primaryExch",
          "listingExchange",
          "listing_exchange",
          "listingExch",
        ],
        "",
      ),
    ),
    position: toStringAmount(
      pickField(raw, ["position", "pos", "qty", "quantity", "shares", "amount"], "0"),
      "0",
    ),
    averageCost: pickNonZeroAmount(
      raw,
      [
        "averageCost",
        "average_cost",
        "avgCost",
        "avg_cost",
        "avgPrice",
        "avg_price",
        "averagePrice",
        "average_price",
        "costBasisPrice",
        "cost_basis_price",
        "costPrice",
        "cost_price",
        "costBasis",
        "cost_basis",
      ],
      "--",
    ),
    marketPrice: toStringAmount(
      pickField(raw, ["marketPrice", "market_price", "mktPrice", "mkt_price", "lastPrice", "price"], "0"),
      "0",
    ),
    marketValue: marketValueStr,
    unrealizedPnl: toStringAmount(
      pickField(raw, ["unrealizedPnl", "unrealizedPnL", "unrealized_pnl", "unrealized", "uPnl", "pnl"], "--"),
      "--",
    ),
    realizedPnl: toStringAmount(
      pickField(
        raw,
        ["realizedPnl", "realizedPnL", "realized_pnl", "realized", "rPnl", "realized_pl", "realizedPl", "realizedPL"],
        "--",
      ),
      "--",
    ),
    weight: weight || "0",
  };
}

function isLikelyPositionItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const src = flattenPositionObject(item);
  return (
    pickField(
      src,
      [
        "symbol",
        "ticker",
        "tickerSymbol",
        "ticker_symbol",
        "contractDesc",
        "contract_desc",
        "contractDescription",
        "contract_description",
        "localSymbol",
        "local_symbol",
        "conid",
        "con_id",
        "conId",
        "position",
        "qty",
        "quantity",
        "mktValue",
        "marketValue",
        "market_value",
      ],
    ) !== undefined
  );
}

function extractPositionsList(payload, depth = 0) {
  if (!payload || depth > 4) return [];
  if (Array.isArray(payload)) {
    if (payload.length === 0) return [];
    if (payload.some(isLikelyPositionItem)) return payload;
    const flattened = [];
    for (const item of payload) {
      flattened.push(...extractPositionsList(item, depth + 1));
    }
    return flattened;
  }
  if (typeof payload !== "object") return [];

  const priorityKeys = [
    "positions",
    "holdings",
    "portfolio",
    "acctPositions",
    "accountPositions",
    "items",
    "data",
    "results",
    "result",
    "records",
    "rows",
    "list",
    "content",
  ];
  for (const key of priorityKeys) {
    if (payload[key] !== undefined) {
      const nested = extractPositionsList(payload[key], depth + 1);
      if (nested.length > 0) return nested;
    }
  }
  for (const [key, value] of Object.entries(payload)) {
    if (priorityKeys.includes(key) || !value || typeof value !== "object") continue;
    const nested = extractPositionsList(value, depth + 1);
    if (nested.length > 0) return nested;
  }
  return [];
}

function extractAccountObject(payload, depth = 0) {
  if (!payload || depth > 4) return null;
  if (Array.isArray(payload)) {
    const folded = foldTagValueArray(payload);
    if (folded && hasSummaryFields(folded)) return folded;
    for (const item of payload) {
      const nested = extractAccountObject(item, depth + 1);
      if (nested && hasSummaryFields(nested)) return nested;
    }
    return null;
  }
  if (typeof payload !== "object") return null;

  if (hasSummaryFields(payload)) return payload;

  if (payload.BASE && typeof payload.BASE === "object" && hasSummaryFields(payload.BASE)) {
    return {
      ...payload.BASE,
      currency: pickField(payload.BASE, SUMMARY_FIELD_ALIASES.currency, "BASE"),
    };
  }
  if (payload.USD && typeof payload.USD === "object" && hasSummaryFields(payload.USD)) {
    return {
      ...payload.USD,
      currency: pickField(payload.USD, SUMMARY_FIELD_ALIASES.currency, "USD"),
    };
  }

  for (const key of [
    "summary",
    "account",
    "accountSummary",
    "balances",
    "ledger",
    "data",
    "result",
    "accounts",
  ]) {
    const candidate = payload[key];
    if (candidate && typeof candidate === "object") {
      const nested = extractAccountObject(candidate, depth + 1);
      if (nested && hasSummaryFields(nested)) return nested;
    }
  }

  for (const value of Object.values(payload)) {
    if (value && typeof value === "object") {
      const nested = extractAccountObject(value, depth + 1);
      if (nested && hasSummaryFields(nested)) return nested;
    }
  }

  return null;
}

function summarizePayloadShape(payload) {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return `keys(${Object.keys(payload).slice(0, 12).join(",")})`;
  }
  if (Array.isArray(payload)) return `array(${payload.length})`;
  return typeof payload;
}

module.exports = {
  DEFAULT_HTTP_TIMEOUT_SEC,
  DEFAULT_MCP_ENDPOINT,
  REQUIRED_SUMMARY_NUMERIC_KEYS,
  SUMMARY_FIELD_ALIASES,
  assertSafeWebUrl,
  createFetchWithTimeout,
  extractAccountObject,
  extractPositionsList,
  flattenPositionObject,
  foldTagValueArray,
  formatFetchTarget,
  hasAllSummaryFields,
  hasSummaryFields,
  isLikelyPositionItem,
  isLoopbackHost,
  mergeSummaryFields,
  normalizeNumericString,
  normalizePositionRow,
  normalizeTimeoutMs,
  parseEndpointHostPort,
  parseSseOrJson,
  pickNonZeroAmount,
  resolveRemoteHttpTimeoutSec,
  summarizePayloadShape,
  toStringAmount,
  unwrapMcpToolResult,
};
