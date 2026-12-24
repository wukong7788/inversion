/**
 * Shared ESM classifier normalizing agent tool calls across `ibkr_mcp`, `moomoo_cli`,
 * and `other` providers for both Electron auditing and React Router dev/SSR/client bundles.
 */

/** @typedef {"ibkr_mcp"|"longbridge_mcp"|"robinhood_mcp"|"moomoo_cli"|"other"} ToolProviderKind */

const SHELL_TOOL_NAMES = new Set([
  "run_command",
  "bash",
  "sh",
  "shell",
  "execute_command",
  "run_shell",
  "run_shell_command",
]);

const GROUPED_MOOMOO_SUBCOMMANDS = new Set([
  "account",
  "option",
  "order",
  "auth",
  "config",
  "quote",
  "market",
  "scanner",
  "screener",
  "sim",
  "watchlist",
]);

/**
 * Extracts raw command-line text from a shell tool call argument payload.
 * @param {unknown} args
 * @returns {string}
 */
function extractShellCommandText(args) {
  if (!args) return "";
  if (typeof args === "string") return args;
  if (typeof args !== "object") return "";
  const record = /** @type {Record<string, unknown>} */ (args);
  for (const key of ["CommandLine", "commandLine", "command", "cmd"]) {
    const val = record[key];
    if (typeof val === "string" && val.trim()) {
      return val;
    }
  }
  return "";
}

/**
 * Strips matching single or double quotes wrapping a shell token.
 * @param {string} token
 * @returns {string}
 */
function stripOuterQuotes(token) {
  if (token.length >= 2) {
    const first = token[0];
    const last = token[token.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return token.slice(1, -1);
    }
  }
  return token;
}

/**
 * Checks whether a shell command token invokes the `moomoo` executable.
 * @param {string} token
 * @returns {boolean}
 */
function isMoomooExecutableToken(token) {
  const clean = stripOuterQuotes(String(token || "").trim());
  if (!clean) return false;
  return clean === "moomoo" || clean.endsWith("/moomoo");
}

/**
 * Extracts normalized Moomoo CLI subcommand(s) from a shell command line.
 * Returns null if the command does not invoke the `moomoo` executable.
 * @param {string} commandText
 * @returns {string|null}
 */
export function extractMoomooCliAction(commandText) {
  const raw = String(commandText || "").trim();
  if (!raw) return null;

  const segments = raw.split(/\s*(?:&&|\|\||;|\||\n)\s*/);
  /** @type {string[]} */
  const subcommands = [];

  for (const segment of segments) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const tokens = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
    let idx = 0;

    while (idx < tokens.length) {
      const tok = stripOuterQuotes(tokens[idx]);
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
        idx += 1;
        continue;
      }
      if (
        tok === "env" ||
        tok === "command" ||
        tok === "nohup" ||
        tok === "time"
      ) {
        idx += 1;
        continue;
      }
      break;
    }

    if (idx >= tokens.length || !isMoomooExecutableToken(tokens[idx])) {
      continue;
    }

    idx += 1;
    /** @type {string[]} */
    const postTokens = [];
    while (idx < tokens.length) {
      const tok = stripOuterQuotes(tokens[idx]);
      if (tok === ">" || tok === ">>" || tok === "<" || tok === "2>&1" || tok === "1>&2") {
        break;
      }
      postTokens.push(tok);
      idx += 1;
    }

    const firstCmd = postTokens.find((tok) => tok && !tok.startsWith("-"));
    if (!firstCmd) {
      subcommands.push("cli");
      continue;
    }

    const firstIndex = postTokens.indexOf(firstCmd);
    const secondCmd = postTokens.slice(firstIndex + 1).find((tok) => tok && !tok.startsWith("-"));
    if (
      GROUPED_MOOMOO_SUBCOMMANDS.has(firstCmd.toLowerCase()) &&
      secondCmd &&
      /^[a-z][a-z0-9_-]*$/.test(secondCmd)
    ) {
      subcommands.push(`${firstCmd} ${secondCmd}`);
    } else {
      subcommands.push(firstCmd);
    }
  }

  if (subcommands.length === 0) return null;
  return Array.from(new Set(subcommands)).join(", ");
}

/**
 * Classifies an agent tool call into `ibkr_mcp`, `moomoo_cli`, or `other`,
 * deriving normalized display identifiers for audit summaries and UI cards.
 * @param {{
 *   skillId?: string,
 *   actionId?: string,
 *   args?: unknown,
 *   provider?: ToolProviderKind,
 *   displaySkillId?: string,
 *   displayActionId?: string,
 * }} [toolCall]
 * @returns {{ provider: ToolProviderKind, displaySkillId: string, displayActionId: string }}
 */
export function classifyToolCall(toolCall) {
  if (toolCall?.provider && toolCall.displaySkillId && toolCall.displayActionId) {
    return {
      provider: toolCall.provider,
      displaySkillId: toolCall.displaySkillId,
      displayActionId: toolCall.displayActionId,
    };
  }

  const rawSkillId = String(toolCall?.skillId || "unknown").trim() || "unknown";
  const rawActionId = String(toolCall?.actionId || rawSkillId).trim() || rawSkillId;

  const lowerSkill = rawSkillId.toLowerCase();
  if (lowerSkill.startsWith("ibkr")) {
    return {
      provider: "ibkr_mcp",
      displaySkillId: rawSkillId,
      displayActionId: rawActionId,
    };
  }
  if (lowerSkill.startsWith("longbridge")) {
    return {
      provider: "longbridge_mcp",
      displaySkillId: rawSkillId,
      displayActionId: rawActionId,
    };
  }
  if (lowerSkill.startsWith("robinhood")) {
    return {
      provider: "robinhood_mcp",
      displaySkillId: rawSkillId,
      displayActionId: rawActionId,
    };
  }

  if (SHELL_TOOL_NAMES.has(rawSkillId.toLowerCase())) {
    const moomooAction = extractMoomooCliAction(extractShellCommandText(toolCall?.args));
    if (moomooAction) {
      return {
        provider: "moomoo_cli",
        displaySkillId: "moomoo-cli",
        displayActionId: moomooAction,
      };
    }
  }

  return {
    provider: "other",
    displaySkillId: rawSkillId,
    displayActionId: rawActionId,
  };
}
