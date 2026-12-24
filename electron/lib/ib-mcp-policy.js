function maskAccountId(accountId) {
  if (!accountId) return "UNKNOWN";
  const s = String(accountId).trim();
  if (!s) return "UNKNOWN";
  if (s.includes("***")) return s;
  if (s.length <= 4) return "****";
  if (s.length <= 6) return `${s.slice(0, 1)}***${s.slice(-2)}`;
  return `${s.slice(0, 2)}***${s.slice(-3)}`;
}

function pickField(record, candidates, fallback = undefined) {
  if (!record || typeof record !== "object") return fallback;
  const lowerMap = new Map(
    Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]),
  );
  for (const name of candidates) {
    if (record[name] !== undefined && record[name] !== null) return record[name];
    const lowered = lowerMap.get(name.toLowerCase());
    if (lowered !== undefined && lowered !== null) return lowered;
  }
  return fallback;
}

function selectAccountId(accountsPayload, allowlistRaw) {
  const allowlist = String(allowlistRaw || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  const candidates = [];
  const collect = (entry) => {
    if (!entry) return;
    if (typeof entry === "string") {
      candidates.push(entry.trim());
    } else if (typeof entry === "object") {
      const id = pickField(
        entry,
        ["accountId", "account_id", "acctId", "acct_id", "selectedAccount", "id", "account"],
        "",
      );
      if (id) candidates.push(String(id).trim());
    }
  };

  if (Array.isArray(accountsPayload)) {
    accountsPayload.forEach(collect);
  } else if (accountsPayload && typeof accountsPayload === "object") {
    for (const key of ["accounts", "accountIds", "acctIds", "items", "data", "results"]) {
      if (Array.isArray(accountsPayload[key])) accountsPayload[key].forEach(collect);
    }
    collect(accountsPayload);
  }

  const unique = [...new Set(candidates.filter(Boolean))];
  if (unique.length === 0) return null;
  if (allowlist.length > 0) {
    const matched = unique.find(
      (acc) => allowlist.includes(acc) || allowlist.includes(maskAccountId(acc)),
    );
    if (!matched) {
      const err = new Error(
        `Authorized IBKR account (${maskAccountId(unique[0])}) is not in configured Account Allowlist.`,
      );
      err.code = "ALLOWLIST_REJECTED";
      throw err;
    }
    return matched;
  }
  return unique[0];
}

const MUTATING_TOOL_ACTION_WORDS = new Set([
  "place",
  "submit",
  "modify",
  "amend",
  "cancel",
  "create",
  "delete",
  "remove",
  "edit",
  "replace",
  "update",
  "execute",
  "exec",
  "whatif",
  "preview",
  "liquidate",
  "close",
  "transfer",
  "withdraw",
  "deposit",
  "confirm",
  "reply",
  "suppress",
  "allocate",
  "rebalance",
  "set",
  "write",
  "post",
  "put",
  "patch",
  "enable",
  "disable",
  "activate",
  "deactivate",
  "switch",
  "buy",
  "sell",
  "short",
  "exercise",
  "roll",
  "assign",
  "send",
  "clear",
  "reset",
  "reauthenticate",
  "logout",
  "tickle",
]);

const SAFE_READ_VERB_WORDS = new Set([
  "get",
  "list",
  "fetch",
  "search",
  "find",
  "read",
  "lookup",
  "query",
  "inspect",
  "describe",
  "check",
  "view",
  "show",
  "discover",
]);

function tokenizeMcpToolName(name) {
  return String(name || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Checks whether an IBKR MCP tool is strictly read-only and safe to expose/call.
 * Fail-closed: rejects mutating verbs (snake_case or camelCase), destructive annotations,
 * and unverified tools lacking both readOnlyHint=true and a recognized read verb prefix.
 * @param {string|{ name?: string, annotations?: { readOnlyHint?: boolean, destructiveHint?: boolean } }} toolOrName
 * @returns {boolean}
 */
function isReadOnlyMcpTool(toolOrName) {
  const tool = typeof toolOrName === "string" ? { name: toolOrName } : toolOrName;
  const name = String(tool?.name || "").trim();
  if (!name) return false;
  if (tool?.annotations?.readOnlyHint === false) return false;
  if (tool?.annotations?.destructiveHint === true) return false;
  if (/what[_-]?if/i.test(name)) return false;

  const tokens = tokenizeMcpToolName(name);
  if (tokens.length === 0) return false;
  if (tokens.some((token) => MUTATING_TOOL_ACTION_WORDS.has(token))) return false;

  const hasSafeReadPrefix = SAFE_READ_VERB_WORDS.has(tokens[0]);
  if (/order|trade/i.test(name) && !hasSafeReadPrefix) return false;
  if (tool?.annotations?.readOnlyHint === true) return true;
  return hasSafeReadPrefix;
}

const PERMITTED_ORDER_TOOL_NAMES = new Set([
  "submit_order",
  "place_order",
  "preview_order",
  "whatif_order",
  "modify_order",
  "cancel_order",
  "answer_order_question",
  "create_order_instruction",
  "delete_order_instruction",
  "get_order_rules",
  "get_order_status",
  "get_order_instructions",
  "get_order_instruction",
  "list_order_instructions",
  "get_account_orders",
  "get_flow_type",
]);

const STAGE_ORDER_TOOL = "create_order_instruction";

const NON_ORDER_BLOCKED_WORDS = new Set([
  "transfer",
  "transfers",
  "withdraw",
  "withdrawal",
  "withdrawals",
  "deposit",
  "deposits",
  "wire",
  "ach",
  "bank",
  "card",
  "liquidate",
  "liquidation",
  "auth",
  "oauth",
  "config",
  "configuration",
  "setting",
  "settings",
  "profile",
  "credential",
  "credentials",
  "password",
  "secret",
  "token",
  "apikey",
  "webhook",
  "logout",
  "reauthenticate",
  "suppress",
  "allocate",
  "rebalance",
  "tickle",
  "fund",
  "funds",
  "funding",
  "payout",
  "kyc",
  "tax",
  "beneficiary",
  "email",
  "phone",
  "subscription",
  "permission",
  "permissions",
]);

const NON_ORDER_ENTITY_WORDS = new Set([
  "account",
  "accounts",
  "subaccount",
  "subaccounts",
  "user",
  "users",
  "profile",
  "profiles",
  "key",
  "keys",
  "session",
  "sessions",
  "wallet",
  "wallets",
]);

const ORDER_DOMAIN_WORDS = new Set([
  "order",
  "orders",
  "trade",
  "trades",
  "trading",
  "dca",
  "grid",
  "buy",
  "sell",
  "whatif",
  "roll",
  "exercise",
]);

/**
 * Checks whether a tool is an order-workflow tool for brokers whose official MCP servers
 * enforce confirmation/isolation on the broker side (e.g. Longbridge, Robinhood),
 * while strictly blocking auth/config mutations and non-order account/fund changes.
 * @param {string|{ name?: string, description?: string }} toolOrName
 * @returns {boolean}
 */
function isBrokerOrderTool(toolOrName) {
  const tool = typeof toolOrName === "string" ? { name: toolOrName } : toolOrName;
  const name = String(tool?.name || "").trim();
  if (!name) return false;
  const lowerName = name.toLowerCase();
  if (PERMITTED_ORDER_TOOL_NAMES.has(lowerName)) return true;

  const tokens = tokenizeMcpToolName(name);
  if (tokens.length === 0) return false;
  if (tokens.some((token) => NON_ORDER_BLOCKED_WORDS.has(token))) return false;
  if (
    tokens.some((token) => NON_ORDER_ENTITY_WORDS.has(token)) &&
    tokens.some((token) => MUTATING_TOOL_ACTION_WORDS.has(token))
  ) {
    return false;
  }

  return tokens.some((token) => ORDER_DOMAIN_WORDS.has(token));
}

function isAgentOrderReviewTool(toolOrName, policyMode = "ibkr_staging") {
  if (policyMode === "broker_order_tools") {
    return isBrokerOrderTool(toolOrName);
  }
  const name = typeof toolOrName === "string" ? toolOrName : toolOrName?.name;
  return PERMITTED_ORDER_TOOL_NAMES.has(name) && name === STAGE_ORDER_TOOL;
}

/**
 * Matches only explicitly allowlisted IBKR order-workflow MCP tools.
 * Note: live mutating order tools (such as submit_order, cancel_order, create_order_instruction)
 * may carry destructiveHint=true in their MCP annotations; they must be permitted when allowOrders is enabled.
 * @param {string|{ name?: string, annotations?: { destructiveHint?: boolean } }} toolOrName
 * @returns {boolean}
 */
function isOrderPlacementTool(toolOrName, policyMode = "ibkr_staging") {
  if (policyMode === "broker_order_tools") {
    return isBrokerOrderTool(toolOrName);
  }
  const tool = typeof toolOrName === "string" ? { name: toolOrName } : toolOrName;
  const name = String(tool?.name || "").trim().toLowerCase();
  if (!name) return false;
  return PERMITTED_ORDER_TOOL_NAMES.has(name);
}

function isPermittedMcpTool(
  toolOrName,
  { allowOrders = false, policyMode = "ibkr_staging" } = {},
) {
  if (isReadOnlyMcpTool(toolOrName)) return true;
  if (allowOrders && isOrderPlacementTool(toolOrName, policyMode)) return true;
  return false;
}

/**
 * Categorizes an IBKR MCP tool for diagnostics and prompt hints.
 * @param {string} [name]
 * @param {string} [description]
 * @returns {"market_data"|"historical"|"options_contracts"|"scanner"|"account"|"orders"|"other"}
 */
function categorizeMcpTool(name = "", description = "") {
  const hay = `${name} ${description}`.toLowerCase();
  if (/order|trade|submit|cancel|instruction/.test(hay)) return "orders";
  if (/hist|bar|ohlc|candle|kline/.test(hay)) return "historical";
  if (/market_?data|quote|snapshot|ticker|price|nbbo|level1/.test(hay)) return "market_data";
  if (/option|strike|expir|chain|greek|secdef|contract|conid|search/.test(hay)) {
    return "options_contracts";
  }
  if (/scanner|screener|scan/.test(hay)) return "scanner";
  if (/account|ledger|summary|position|holding|portfolio|pnl|cash/.test(hay)) {
    return "account";
  }
  return "other";
}

const NORMALIZED_ACCOUNT_ARG_KEYS = new Set([
  "account_id",
  "acct_id",
  "accountid",
  "acctid",
  "subaccount_id",
  "subaccountid",
  "subaccount",
  "account_number",
  "accountnumber",
  "account",
  "acct",
  "accounts",
  "accountids",
  "acctids",
  "ibaccount",
  "ib_account",
]);

function validateToolArgsAgainstAllowlist(args, allowlistRaw) {
  const allowlist = String(allowlistRaw || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (allowlist.length === 0 || !args || typeof args !== "object") return;

  const visited = new Set();

  const validateScalarValue = (key, rawVal) => {
    if (Array.isArray(rawVal)) {
      for (const item of rawVal) {
        validateScalarValue(key, item);
      }
      return;
    }
    if (rawVal && typeof rawVal === "object") {
      walkObject(rawVal);
      return;
    }
    const candidate = String(rawVal ?? "").trim();
    if (!candidate) return;
    const matched =
      allowlist.includes(candidate) || allowlist.includes(maskAccountId(candidate));
    if (!matched) {
      const err = new Error(
        `Account argument '${key}' (${maskAccountId(candidate)}) is not in configured Account Allowlist.`,
      );
      err.code = "ALLOWLIST_REJECTED";
      throw err;
    }
  };

  const walkObject = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 8) return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        walkObject(item, depth + 1);
      }
      return;
    }

    for (const [key, val] of Object.entries(node)) {
      const normalizedKey = String(key || "").trim().toLowerCase();
      if (NORMALIZED_ACCOUNT_ARG_KEYS.has(normalizedKey)) {
        validateScalarValue(key, val);
      } else if (val && typeof val === "object") {
        walkObject(val, depth + 1);
      }
    }
  };

  walkObject(args, 0);
}

function isSafeReadOnlySnapshotTool(toolOrName) {
  if (isReadOnlyMcpTool(toolOrName)) return true;
  const tool = typeof toolOrName === "string" ? { name: toolOrName } : toolOrName;
  const name = String(tool?.name || "").trim();
  if (!name) return false;
  if (tool?.annotations?.readOnlyHint === false) return false;
  if (tool?.annotations?.destructiveHint === true) return false;
  if (/what[_-]?if|order|trade/i.test(name)) return false;

  const tokens = tokenizeMcpToolName(name);
  if (tokens.length === 0) return false;
  if (
    tokens.some(
      (token) => MUTATING_TOOL_ACTION_WORDS.has(token) || NON_ORDER_BLOCKED_WORDS.has(token),
    )
  ) {
    return false;
  }
  return tokens.some((token) =>
    /^(?:account|accounts|subaccount|subaccounts|portfolio|summary|position|positions|holding|holdings|ledger|balance|balances)$/.test(
      token,
    ),
  );
}

module.exports = {
  isAgentOrderReviewTool,
  isBrokerOrderTool,
  isSafeReadOnlySnapshotTool,
  PERMITTED_ORDER_TOOL_NAMES,
  categorizeMcpTool,
  isOrderPlacementTool,
  isPermittedMcpTool,
  isReadOnlyMcpTool,
  maskAccountId,
  pickField,
  selectAccountId,
  validateToolArgsAgainstAllowlist,
};
