const fs = require("fs");
const path = require("path");
const { DEFAULT_AGY_MODEL, resolveAgyModel } = require("./agy-runner");
const defaultProjectPromptConfig = require("./default-project-prompt.json");
const defaultShortTermProjectPromptConfig = require("./default-short-term-project-prompt.json");
const defaultWeeklyIncomeProjectPromptConfig = require("./default-weekly-income-project-prompt.json");
const defaultSystemPromptConfig = require("./default-system-prompt.json");

const DEFAULT_AGY_MODEL_LABEL = "Gemini 4 Hydrogen";
const AGY_MODEL_LABELS = {
  [DEFAULT_AGY_MODEL]: DEFAULT_AGY_MODEL_LABEL,
  "gemini-4-neon": "Gemini 4 Neon",
  "gemini-4-argon": "Gemini 4 Argon",
  "gemini-4-carbon": "Gemini 4 Carbon",
};

function formatAgyModelLabel(modelId) {
  const resolved = resolveAgyModel(modelId);
  return AGY_MODEL_LABELS[resolved] || resolved;
}

const MAX_STARRED_PROMPT_SYMBOLS = 200;
const DEFAULT_PROJECT_PROMPT = Array.isArray(defaultProjectPromptConfig?.lines)
  ? defaultProjectPromptConfig.lines.join("\n")
  : "搜索结果要加入引用来源";
const DEFAULT_SHORT_TERM_PROJECT_PROMPT = Array.isArray(
  defaultShortTermProjectPromptConfig?.lines,
)
  ? defaultShortTermProjectPromptConfig.lines.join("\n")
  : "";
const DEFAULT_WEEKLY_INCOME_PROJECT_PROMPT = Array.isArray(
  defaultWeeklyIncomeProjectPromptConfig?.lines,
)
  ? defaultWeeklyIncomeProjectPromptConfig.lines.join("\n")
  : "";
const DEFAULT_SYSTEM_PROMPT = Array.isArray(defaultSystemPromptConfig?.lines)
  ? defaultSystemPromptConfig.lines.join("\n")
  : "搜索结果要加入引用来源";
const MAX_PROJECT_PROMPT_LENGTH =
  Number.isFinite(Number(defaultProjectPromptConfig?.maxLength)) &&
  Number(defaultProjectPromptConfig.maxLength) > 0
    ? Number(defaultProjectPromptConfig.maxLength)
    : 16000;
const STARRED_FILE = "starred.json";

function resolveStarredFilePath(dataDir, projectRoot) {
  const baseDir =
    (typeof dataDir === "string" && dataDir.trim()) ||
    (typeof process.env.INVERSION_DATA_DIR === "string" &&
      process.env.INVERSION_DATA_DIR.trim()) ||
    path.join(projectRoot, "data");
  return path.join(baseDir, STARRED_FILE);
}

function readStarredSymbols(dataDir, projectRoot, appendLog = () => {}) {
  const filePath = resolveStarredFilePath(dataDir, projectRoot);
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Set(
        parsed
          .filter((item) => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim().toUpperCase()),
      ),
    ];
  } catch (error) {
    appendLog(`[agent] Failed to read starred symbols: ${error.message}`);
    return [];
  }
}

function formatStarredSymbolsForPrompt(starredSymbols) {
  if (!Array.isArray(starredSymbols) || starredSymbols.length === 0) {
    return "（当前无星标标的）";
  }
  if (starredSymbols.length <= MAX_STARRED_PROMPT_SYMBOLS) {
    return starredSymbols.join(", ");
  }
  const shown = starredSymbols.slice(0, MAX_STARRED_PROMPT_SYMBOLS);
  return `${shown.join(", ")} (+${starredSymbols.length - shown.length} more)`;
}

function expandProjectPromptTemplate(template, { starredSymbols = [] } = {}) {
  const raw = String(template ?? "").trim();
  if (!raw) return "";
  const starredText = formatStarredSymbolsForPrompt(starredSymbols);
  return raw.replace(/\{\{\s*starred\s*\}\}/gi, starredText);
}

function readPromptFileSettings(promptPath, fallbackPrompt, label, appendLog = () => {}) {
  try {
    if (!fs.existsSync(promptPath)) {
      return {
        prompt: fallbackPrompt,
        defaultPrompt: fallbackPrompt,
        updatedAt: null,
        isDefault: true,
      };
    }
    const raw = JSON.parse(fs.readFileSync(promptPath, "utf8"));
    const prompt = typeof raw?.prompt === "string" ? raw.prompt : fallbackPrompt;
    return {
      prompt,
      defaultPrompt: fallbackPrompt,
      updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : null,
      isDefault: false,
    };
  } catch (error) {
    appendLog(`[agent] Failed to read ${label} config: ${error.message}`);
    return {
      prompt: fallbackPrompt,
      defaultPrompt: fallbackPrompt,
      updatedAt: null,
      isDefault: true,
    };
  }
}

function readProjectPromptSettings(promptPath, appendLog = () => {}) {
  return readPromptFileSettings(promptPath, DEFAULT_PROJECT_PROMPT, "project prompt", appendLog);
}

function readSystemPromptSettings(promptPath, appendLog = () => {}) {
  return readPromptFileSettings(promptPath, DEFAULT_SYSTEM_PROMPT, "system prompt", appendLog);
}

function writeAtomicJson(targetPath, payload) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tempPath, targetPath);
}

function writePromptFileSettings(promptPath, nextPrompt, fallbackPrompt) {
  const normalized = String(nextPrompt ?? "").replace(/\r\n/g, "\n").trim();
  if (normalized.length > MAX_PROJECT_PROMPT_LENGTH) {
    throw new Error(`Project prompt exceeds ${MAX_PROJECT_PROMPT_LENGTH} characters`);
  }
  const updatedAt = new Date().toISOString();
  writeAtomicJson(promptPath, { prompt: normalized, updatedAt });
  return {
    prompt: normalized,
    defaultPrompt: fallbackPrompt,
    updatedAt,
    isDefault: false,
  };
}

function writeProjectPromptSettings(promptPath, nextPrompt) {
  return writePromptFileSettings(promptPath, nextPrompt, DEFAULT_PROJECT_PROMPT);
}

function writeSystemPromptSettings(promptPath, nextPrompt) {
  return writePromptFileSettings(promptPath, nextPrompt, DEFAULT_SYSTEM_PROMPT);
}

function readConnectorSettings(connectorsPath, appendLog = () => {}) {
  try {
    if (!fs.existsSync(connectorsPath)) {
      return { ibkrMcp: false, longbridgeMcp: false, robinhoodMcp: false };
    }
    const raw = JSON.parse(fs.readFileSync(connectorsPath, "utf8"));
    return {
      ibkrMcp: Boolean(raw?.ibkrMcp),
      longbridgeMcp: Boolean(raw?.longbridgeMcp),
      robinhoodMcp: Boolean(raw?.robinhoodMcp),
    };
  } catch (error) {
    appendLog(`[agent] Failed to read connectors config: ${error.message}`);
    return { ibkrMcp: false, longbridgeMcp: false, robinhoodMcp: false };
  }
}

function writeConnectorSettings(connectorsPath, nextState) {
  writeAtomicJson(connectorsPath, {
    ibkrMcp: Boolean(nextState?.ibkrMcp),
    longbridgeMcp: Boolean(nextState?.longbridgeMcp),
    robinhoodMcp: Boolean(nextState?.robinhoodMcp),
  });
}

const SKILL_METADATA = {
  "options-advisor": {
    icon: "⚡",
    examplePrompt: "/options-advisor 帮我扫描 NVDA 和 TSLA 的 Put Credit Spread 策略与预算",
    actions: [
      {
        id: "options.scan",
        title: "Scan Options",
        description: "运行期权策略扫描并评估候选合约与预算。",
        inputSchema: { symbols: "string" },
        outputSchema: {},
        requiresApproval: false,
      },
    ],
  },
  earnings: {
    icon: "📑",
    examplePrompt: "/earnings 总结 NVDA 最新财报电话会议与业绩指引",
  },
  analyst: {
    icon: "📊",
    examplePrompt: "/analyst 对比 MSFT 与 GOOGL 估值与最新季度表现",
  },
  thesis: {
    icon: "🎯",
    examplePrompt: "/thesis 提炼与追踪 AAPL 核心投资主线与动量评分",
  },
  "ib-skill": {
    icon: "🛡️",
    examplePrompt: "/ib-skill 检查 IBKR Gateway 连接状态与账户持仓快照",
    actions: [
      {
        id: "ib.status",
        title: "IB Gateway Status",
        description: "Check Gateway/TWS socket and account mode.",
        inputSchema: {},
        outputSchema: {},
        requiresApproval: false,
        defaultMode: "paper",
      },
    ],
  },
  "options-expert": {
    icon: "🐅",
    examplePrompt: "/options-expert 查询 TSLA 本周 Sell Put 行情与权利金",
  },
  "moomoo-options": {
    icon: "🐄",
    examplePrompt: "/moomoo-options 批量扫描星标标的的 IV Rank、HV 与期权链 Greeks/OI",
  },
  "short-term-options": {
    icon: "⚡",
    examplePrompt:
      "/short-term-options 扫描 NVDA、QQQ 未来 5-14 DTE 的技术面、Expected Move、GEX/大单异动与短期期权候选",
  },
  "weekly-income-options": {
    icon: "🏦",
    examplePrompt:
      "/weekly-income-options 为本周稳健收租 $50–$200 筛选 SPY、QQQ、IWM、GLD、TLT 7–14 DTE 低风险定义风险收租价差组合",
  },
  classify_concepts: {
    icon: "🏷️",
    examplePrompt: "/classify_concepts 对半导体与 AI 算力链标的进行概念归类",
  },
};

const PROJECT_DEV_ONLY_SKILLS = new Set(["code-review", "react-router"]);

const SKILL_MANIFESTS = [
  {
    id: "options-advisor",
    displayName: "Options Advisor v2",
    description: "美股/ETF 期权策略顾问（Put Credit Spread、Protective Put、LEAP Call）。",
    icon: "⚡",
    examplePrompt: "/options-advisor 帮我扫描 NVDA 和 TSLA 的 Put Credit Spread 策略与预算",
    actions: [
      {
        id: "options.scan",
        title: "Scan Options",
        description: "运行期权策略扫描并评估候选合约与预算。",
        inputSchema: { symbols: "string" },
        outputSchema: {},
        requiresApproval: false,
      },
    ],
    riskLevel: "read",
  },
  {
    id: "ib-skill",
    displayName: "IB Skill",
    description: "Interactive Brokers connection diagnostics and account snapshots.",
    icon: "🛡️",
    examplePrompt: "/ib-skill 检查 IBKR Gateway 连接状态与账户持仓快照",
    actions: [
      {
        id: "ib.status",
        title: "IB Gateway Status",
        description: "Check Gateway/TWS socket and account mode.",
        inputSchema: {},
        outputSchema: {},
        requiresApproval: false,
        defaultMode: "paper",
      },
    ],
    riskLevel: "read",
  },
  {
    id: "moomoo-options",
    displayName: "Moomoo Options & Trading",
    description: "Moomoo CLI 批量查询正股快照、IV Rank/HV、期权链 Greeks/OI，以及账户查询与受控下单/模拟交易。",
    icon: "🐄",
    examplePrompt: "/moomoo-options 批量扫描星标标的的 IV Rank、HV 与期权链 Greeks/OI",
    actions: [],
    riskLevel: "trade",
  },
  {
    id: "short-term-options",
    displayName: "Short-Term Options (5–14 DTE)",
    description:
      "针对 5–14 DTE 美股与 ETF 短周期期权机会的只读扫描与决策工作流；汇总 K 线技术面、Expected Move vs ATR、GEX/Max Pain/OI 增量、异动流与事件雷达。",
    icon: "⚡",
    examplePrompt:
      "/short-term-options 扫描 NVDA、QQQ 未来 5-14 DTE 的技术面、Expected Move、GEX/大单异动与短期期权候选",
    actions: [],
    riskLevel: "read",
  },
  {
    id: "weekly-income-options",
    displayName: "Weekly Income Options ($50–$200/wk)",
    description:
      "面向每周稳健收租 $50–$200 的 7–14 DTE 纯定义风险卖方工作流；优先宽基/避险 ETF，筛查 0.10–0.20 Delta、Put/Call Wall 外侧及单笔最大亏 ≤ $600 价差与铁鹰组合。",
    icon: "🏦",
    examplePrompt:
      "/weekly-income-options 为本周稳健收租 $50–$200 筛选 SPY、QQQ、IWM、GLD、TLT 7–14 DTE 低风险定义风险收租价差组合",
    actions: [],
    riskLevel: "read",
  },
];

function resolveAppSkillsDirectory(projectRoot, dataDir = null) {
  const effectiveDataDir = dataDir || process.env.INVERSION_DATA_DIR || path.join(projectRoot, "data");
  const appSkillsDir = path.join(effectiveDataDir, "app-skills");
  if (fs.existsSync(appSkillsDir)) {
    return appSkillsDir;
  }
  const canonicalProjectDir = path.join(projectRoot, ".agents", "skills");
  if (fs.existsSync(canonicalProjectDir)) {
    return canonicalProjectDir;
  }
  return path.join(projectRoot, ".agent", "skills");
}

function listDisabledAppSkills(projectRoot, dataDir = null) {
  const effectiveDataDir = dataDir || process.env.INVERSION_DATA_DIR || path.join(projectRoot, "data");
  const appSkillsDir = path.join(effectiveDataDir, "app-skills");
  if (!fs.existsSync(appSkillsDir)) return [];
  try {
    const entries = fs.readdirSync(appSkillsDir, { withFileTypes: true });
    const disabled = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (PROJECT_DEV_ONLY_SKILLS.has(entry.name)) continue;
      const enabledPath = path.join(appSkillsDir, entry.name, "SKILL.md");
      const disabledPath = path.join(appSkillsDir, entry.name, "SKILL.md.disabled");
      if (!fs.existsSync(enabledPath) && fs.existsSync(disabledPath)) {
        disabled.push(entry.name);
      }
    }
    return disabled;
  } catch {
    return [];
  }
}

function scanSkills(projectRoot, dataDir = null) {
  const skillsDir = resolveAppSkillsDirectory(projectRoot, dataDir);
  if (!fs.existsSync(skillsDir)) {
    return SKILL_MANIFESTS;
  }
  try {
    const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
    const skills = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (PROJECT_DEV_ONLY_SKILLS.has(entry.name)) continue;
      const skillMdPath = path.join(skillsDir, entry.name, "SKILL.md");
      if (!fs.existsSync(skillMdPath)) continue;

      let displayName = entry.name;
      let description = "";
      try {
        const content = fs.readFileSync(skillMdPath, "utf8");
        const fmMatch = content.match(/^---\s*[\r\n]+([\s\S]*?)[\r\n]+---/);
        if (fmMatch) {
          const lines = fmMatch[1].split(/[\r\n]+/);
          for (const line of lines) {
            const colonIdx = line.indexOf(":");
            if (colonIdx > 0) {
              const key = line.slice(0, colonIdx).trim();
              const val = line.slice(colonIdx + 1).trim();
              if (key === "name" && val) displayName = val;
              if (key === "description" && val) description = val;
            }
          }
        }
        if (!description) {
          const lines = content.replace(/^---\s*[\s\S]*?---\s*/, "").split(/[\r\n]+/);
          const firstP = lines.find((l) => l.trim() && !l.trim().startsWith("#"));
          if (firstP) description = firstP.trim().slice(0, 160);
        }
      } catch {
        // ignore read error
      }

      if (PROJECT_DEV_ONLY_SKILLS.has(displayName)) continue;

      const meta = SKILL_METADATA[entry.name] || {};
      skills.push({
        id: entry.name,
        displayName: displayName || entry.name,
        description: description || `Skill: ${entry.name}`,
        actions: meta.actions || [],
        riskLevel: "read",
        icon: meta.icon || "⚡",
        examplePrompt: meta.examplePrompt || `/${entry.name} `,
      });
    }

    const priority = [
      "short-term-options",
      "weekly-income-options",
      "options-advisor",
      "moomoo-options",
      "earnings",
      "analyst",
      "thesis",
      "ib-skill",
      "options-expert",
      "classify_concepts",
    ];
    skills.sort((a, b) => {
      const idxA = priority.indexOf(a.id);
      const idxB = priority.indexOf(b.id);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.id.localeCompare(b.id);
    });

    return skills.length > 0 ? skills : SKILL_MANIFESTS;
  } catch {
    return SKILL_MANIFESTS;
  }
}

function generateSmartTitle(prompt) {
  const cleaned = prompt.trim().replace(/[\r\n]+/g, " ");
  const tickerMatch = cleaned.match(/\b([A-Z]{2,5})\b/i);
  const ticker = tickerMatch ? tickerMatch[1].toUpperCase() : null;

  if (cleaned.includes("期权") || cleaned.toLowerCase().includes("option")) {
    return ticker ? `${ticker} 期权策略评估` : "期权策略评估";
  }
  if (cleaned.includes("财报") || cleaned.toLowerCase().includes("earning")) {
    return ticker ? `${ticker} 财报分析` : "财报分析";
  }
  if (cleaned.includes("IB") || cleaned.includes("持仓") || cleaned.includes("账户")) {
    return ticker ? `${ticker} 持仓与账户诊断` : "IBKR 账户与持仓诊断";
  }
  if (cleaned.includes("扫描") || cleaned.toLowerCase().includes("scan")) {
    return ticker ? `${ticker} 标的扫描` : "量化标的扫描";
  }
  return cleaned.slice(0, 24) || "New Chat";
}

module.exports = {
  DEFAULT_PROJECT_PROMPT,
  DEFAULT_SHORT_TERM_PROJECT_PROMPT,
  DEFAULT_WEEKLY_INCOME_PROJECT_PROMPT,
  DEFAULT_SYSTEM_PROMPT,
  MAX_PROJECT_PROMPT_LENGTH,
  SKILL_MANIFESTS,
  expandProjectPromptTemplate,
  formatAgyModelLabel,
  generateSmartTitle,
  listDisabledAppSkills,
  readConnectorSettings,
  readProjectPromptSettings,
  readStarredSymbols,
  readSystemPromptSettings,
  scanSkills,
  writeConnectorSettings,
  writeProjectPromptSettings,
  writeSystemPromptSettings,
};
