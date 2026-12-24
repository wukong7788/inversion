const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const {
  buildMoomooExpandedEnv,
  resolveMoomooBinary,
  sanitizeErrorMessage,
} = require("./moomoo-cli-status");

const execFileAsync = promisify(execFile);
const COMMANDS = [
  "snapshot",
  "kline",
  "history-kline",
  "option chain",
  "option-underlying-overview",
  "option-underlying-his-volatility",
  "option-data",
  "option-iv-smile",
  "option-gamma-exposure",
  "option-max-pain",
  "option-screen",
  "option-seller-screener",
  "option-trade-interest-distribution",
  "option-underlying-his-statistic",
  "option-event",
  "unusual technical-signals",
  "unusual derivatives-activity",
  "unusual capital-flows",
  "basicinfo",
  "financials-estimate",
  "earnings-calendar",
  "dividend-calendar",
  "economic-calendar",
  "economic-calendar-list",
  "macro-fed-watch-target-rate",
  "news-by-security",
  "search",
  "chip-distribution",
  "account list",
  "account funds",
  "position",
  "order list",
  "order buy",
  "order sell",
  "order modify",
  "order cancel",
  "sim account list",
  "sim position",
  "sim order list",
  "sim order buy",
  "sim order sell",
  "sim order modify",
  "sim order cancel",
];
const FLAGS = new Set([
  "start",
  "end",
  "filter-standard",
  "index-option-type",
  "codes",
  "count",
  "end-time",
  "expire-time",
  "far-expire-time",
  "filter-expiration-cycles",
  "hv-time-period",
  "limit",
  "query-time-period",
  "spread",
  "strategy",
  "view",
  "point-count",
  "only-max-pain",
  "estimate-type",
  "fut-count",
  "hist-count",
  "period-type",
  "begin-date",
  "end-date",
  "market",
  "sort-type",
  "page-size",
  "symbol",
  "field-filter",
  "next-key",
  "request-exact-data",
  "sort-obj",
  "strategy-param",
  "is-asc",
  "option-market",
  "seller-type",
  "date",
  "page-flag",
  "ktype",
  "autype",
  "extended-time",
  "num",
  "next-time",
  "data-type",
  "begin-time",
  "keyword",
  "search-type",
  "time-order-type",
  "timezone",
  "only-focus",
  "star",
  "tab-type",
  "account",
  "currency",
  "type",
  "price",
  "qty",
  "time-in-force",
  "exchange",
  "execute",
  "remark",
  "order-id",
  "status",
  "side",
]);
const BOOLEAN_FLAGS = new Set(["only-focus", "only-max-pain", "is-asc"]);

const MOOMOO_QUOTE_TOOL = {
  type: "function",
  name: "inversion_moomoo_quote",
  description:
    "Run a Moomoo CLI market data query, account/position lookup, or order/sim trading command (live order placement/modify/cancel requires two-step preview then --execute confirmation code) and return JSON. Use option-underlying-overview with --codes=US.AAPL,US.MSFT; quote snapshots, klines, and order positional arguments (e.g. symbol, qty, orderId) go in symbols.",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", enum: COMMANDS },
      symbols: { type: "array", items: { type: "string" } },
      flags: {
        type: "array",
        items: {
          type: "string",
          description:
            "Endpoint flag in --name=value form, or bare --name for boolean flags (only-focus, only-max-pain, is-asc)",
        },
      },
    },
    required: ["command"],
    additionalProperties: false,
  },
};

function isAllowedFlag(flag) {
  if (typeof flag !== "string") return false;
  const bareMatch = /^--([a-z-]+)$/u.exec(flag);
  if (bareMatch) return BOOLEAN_FLAGS.has(bareMatch[1]);
  const kvMatch = /^--([a-z-]+)=[^\p{C}]{1,2000}$/u.exec(flag);
  return Boolean(kvMatch && FLAGS.has(kvMatch[1]));
}

function buildMoomooQuoteArgs({ command, symbols = [], flags = [] } = {}) {
  if (!COMMANDS.includes(command)) {
    throw new Error("Moomoo 命令不在支持范围内（仅允许行情、账户查询及受控交易命令）。");
  }
  if (
    !Array.isArray(symbols) ||
    symbols.length > 100 ||
    !symbols.every(
      (symbol) =>
        typeof symbol === "string" &&
        /^[A-Z0-9.:-]{1,80}$/i.test(symbol) &&
        !symbol.startsWith("-"),
    )
  ) {
    throw new Error("Moomoo 标的代码无效。");
  }
  if (!Array.isArray(flags) || flags.length > 16 || !flags.every(isAllowedFlag)) {
    throw new Error("Moomoo 参数不在支持范围内，请使用 --参数=值。");
  }
  return [...command.split(" "), ...symbols, ...flags, "--format", "json"];
}

async function runMoomooQuote(args, { cwd, signal }) {
  const env = buildMoomooExpandedEnv();
  const binary = await resolveMoomooBinary({ env });
  if (!binary) throw new Error("未检测到本机 Moomoo CLI。");
  try {
    const { stdout } = await execFileAsync(binary, args, {
      cwd,
      env,
      signal,
      timeout: 15_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  } catch (error) {
    throw new Error(sanitizeErrorMessage(error.stderr || error.message));
  }
}

module.exports = { MOOMOO_QUOTE_TOOL, buildMoomooQuoteArgs, runMoomooQuote };
