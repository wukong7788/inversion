import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import { getDataDir, getProjectRoot } from "./paths.server";

/**
 * Project engineering skills kept exclusively in `.agents/skills/` for IDE/coding agents.
 * They are never copied into or toggled by the Inversion APP runtime directory.
 */
export const PROJECT_DEV_ONLY_SKILLS = new Set(["code-review", "react-router"]);

export type SkillCategory = "quant" | "research" | "broker" | "dev";

export interface SkillDetails {
  purpose: string;
  triggerScenario: string;
  keyInputs: string;
  expectedOutput: string;
  underlyingCli: string;
}

export interface SkillItem {
  id: string;
  name: string;
  title: string;
  description: string;
  category: SkillCategory;
  categoryLabel: string;
  enabled: boolean;
  rawMarkdown: string;
  cliSnippet: string;
  tags: string[];
  details: SkillDetails;
}

const SKILL_METADATA_MAP: Record<
  string,
  {
    title: string;
    category: SkillCategory;
    categoryLabel: string;
    tags: string[];
    details: SkillDetails;
  }
> = {
  "options-advisor": {
    title: "期权策略顾问 (Options Advisor v2)",
    category: "quant",
    categoryLabel: "量化策略",
    tags: ["美股期权", "Credit Spread", "Protective Put", "LEAPs", "Python CLI"],
    details: {
      purpose:
        "为用户已经认可的美股或 ETF 匹配看跌信用价差（Put Credit Spread 收取权利金）、持股保护性看跌（Protective Put 锁定下行）或企稳后的长期实值看涨（LEAP Call）。",
      triggerScenario:
        "选定优质美股标的后希望评估期权组合对冲风险或增厚收益，或联动 IBKR 正股持仓计算保护合约。",
      keyInputs:
        "option_config.json 标的偏好、IBKR 只读账户快照、DataProvider 日线与波动率上下文。",
      expectedOutput:
        "逐标的决策简报（CANDIDATE/WATCH/BLOCKED 评级）、具体合约行权价、到期日与预算上限。",
      underlyingCli: "uv run python -m strategies.options_advisor scan --offline",
    },
  },
  analyst: {
    title: "行业投资研究与 SEC 财报对比 (Analyst)",
    category: "research",
    categoryLabel: "投研分析",
    tags: ["SEC EDGAR", "10-K/10-Q", "SaaS v6", "Big Tech v2", "同业估值"],
    details: {
      purpose:
        "生成机构级深度行业研究与财务比较底稿。SaaS v6 专家聚焦营收增长质量、自由现金流与 SBC 稀释；Big Tech v2 专家评估 AI 价值链 CapEx 资本回报率与情景估值。",
      triggerScenario:
        "深入研读个股基本面、需要穿透 SEC 官方财报实际披露、或在同一细分赛道的多家龙头间做定量取舍时。",
      keyInputs: "omdo SEC 10-K/10-Q 官方财务事实、INVERSION_DATA_DIR 研究快照。",
      expectedOutput:
        "横向对比底稿 tables.md、结构化数据 snapshot.json、估值敏感度区间与推翻条件。",
      underlyingCli:
        "uv run python .agents/skills/analyst/scripts/analyze_metrics.py NVDA --data-dir data --sector bigtech",
    },
  },
  earnings: {
    title: "财报电话会议与业绩动能提取 (Earnings)",
    category: "research",
    categoryLabel: "投研分析",
    tags: ["电话会纪要", "业绩指引", "管理层语气", "动能评分", "SEC 对账"],
    details: {
      purpose:
        "自动化获取并精读季度财报电话会议（Earnings Call Transcript），提炼带原文指纹引用的管理层前瞻指引（Guidance）、业务动能与核心经营风险摘要。",
      triggerScenario:
        "公司发布最新季度财报后，需要穿透营收数字、快速捕捉管理层一手表态与业务放缓/加速信号。",
      keyInputs: "财报电话会 Transcript 全文、omdo SEC 权威季报事实。",
      expectedOutput:
        "结构化指引对比清单（原文引据与分析师 Q&A 关注点）、业务动能打分与 SEC 对账报告。",
      underlyingCli: "uv run python .agents/skills/earnings/scripts/fetcher.py <URL> --symbol NVDA",
    },
  },
  "code-review": {
    title: "工程合规与量化精度代码审查 (Code Review · 开发态专用)",
    category: "dev",
    categoryLabel: "开发规范",
    tags: ["开发态专用", "AGENTS.md 守则", "Open-Core 边界", "严格 TypeScript"],
    details: {
      purpose:
        "机构级代码质量把关。严格审查 Open-Core omdo 边界、活体投研图谱校验闸门、第一性原理×红队上下文隔离、Electron 沙箱与 React Router 架构规范。",
      triggerScenario: "完成功能开发、重构研究引擎、或准备提交代码之前执行合规性检查。",
      keyInputs: "Git diff 差异代码、目标文件列表、AGENTS.md 宪章约束。",
      expectedOutput: "阻断级硬违规清单、数值计算与并发风险评估、自动化测试验证建议。",
      underlyingCli: "cd frontend && bun run check",
    },
  },
  "moomoo-options": {
    title: "Moomoo 只读期权链与波动率批量扫描 (Moomoo Options)",
    category: "quant",
    categoryLabel: "量化策略",
    tags: ["Moomoo CLI", "只读研究", "IV Rank/Percentile", "批量 Greeks/OI", "禁止下单"],
    details: {
      purpose:
        "使用只读 Moomoo CLI 高速批量查询美股/ETF 行情快照、IV Rank/Percentile、多周期 HV、历史波动率、期权链及批量合约 Greeks/IV/OI；严格禁止下单或改撤单。",
      triggerScenario: "批量对比自选股波动率分位、筛查期权链候选合约与事件前后 IV/HV 结构时。",
      keyInputs: "本机已登录的 moomoo CLI、目标标的代码（US.<TICKER>）。",
      expectedOutput: "结构化 JSON 行情快照、波动率分位与候选合约 Greeks/OI 对比表。",
      underlyingCli: "moomoo option-underlying-overview --codes US.AAPL,US.NVDA --format json",
    },
  },
  "short-term-options": {
    title: "5–14 DTE 短周期期权战术扫描 (Short-Term Options)",
    category: "quant",
    categoryLabel: "量化策略",
    tags: ["5-14 DTE", "Expected Move vs ATR", "GEX / Max Pain", "定义风险价差", "Moomoo 只读"],
    details: {
      purpose:
        "面向 1–2 周（5–14 DTE）短周期期权机会的一站式只读扫描与决策工作流：汇总日线/60m 技术指标、ATM Expected Move vs ATR、GEX/Max Pain/OI 增量与定义风险价差。",
      triggerScenario:
        "评估未来 5–14 天短线突破、高波卖出或事件前后错配期权价差，且需规避 0–2 DTE 末日裸暴露时。",
      keyInputs: "标的代码列表、Moomoo CLI 只读行情与事件数据、IBKR MCP 实盘盘口与购买力复核。",
      expectedOutput:
        "含技术面、波动率定价（Cheap/Fair/Rich）、GEX/Max Pain 磁吸位与三路退出规则的扫描报告。",
      underlyingCli:
        "uv run python -m data.short_term_options scan --symbols NVDA,QQQ --min-dte 5 --max-dte 14 --format json",
    },
  },
  "weekly-income-options": {
    title: "每周稳健收租 $50–$200 策略 (Weekly Income Options)",
    category: "quant",
    categoryLabel: "量化策略",
    tags: ["7-14 DTE", "每周收租", "卖方定义风险", "铁鹰区间", "Moomoo 只读"],
    details: {
      purpose:
        "面向每周稳定收租 $50–$200 的 7–14 DTE 纯定义风险卖方现金流工作流：以宽基与避险 ETF 为压舱池、低 Delta（0.10–0.20）且尽量位于 Put/Call Wall 外侧。",
      triggerScenario:
        "每周挑选 2–4 笔无财报、低相关性的高胜率卖 Put/Call 收租价差或双向收租铁鹰组合。",
      keyInputs:
        "ETF 与星标代码列表、Moomoo CLI 只读链与事件雷达、IBKR MCP 实时持仓与双边盘口终审。",
      expectedOutput:
        "周度收租组合拼盘汇总、标准 option-card 及 50% 止盈 / 1.5x 止损 / ≤3 DTE 退出规则。",
      underlyingCli:
        "uv run python -m data.short_term_options scan --symbols SPY,QQQ,IWM,GLD,TLT --profile income --min-dte 7 --max-dte 14 --max-loss 600 --out /tmp/sto_income_full.json",
    },
  },
  thesis: {
    title: "标的投资主线提炼与追踪 (Investment Thesis)",
    category: "research",
    categoryLabel: "投研分析",
    tags: ["投资逻辑", "拆弹矩阵", "推翻条件", "主线动能打分", "结构化契约"],
    details: {
      purpose:
        "提炼与持续追踪个股核心投资主线（Investment Thesis）。建立结构化买入理由、跨季拆弹矩阵（Hurdles）、正反向催化剂与逻辑推翻阈值。",
      triggerScenario: "构建投研图谱、记录买入依据，或重大事件与财报后验证主线动能是否强化/弱化。",
      keyInputs: "标的历次研报结论、最新 SEC 事实、投资主线契约 JSON。",
      expectedOutput: "符合契约标准的 thesis.json 记录，包含动量打分、加强/削弱事实与跟踪计划。",
      underlyingCli: "uv run python data/thesis.py show NVDA",
    },
  },
  "ib-skill": {
    title: "IBKR 盈透证券快照与链路诊断 (IBKR Telemetry)",
    category: "broker",
    categoryLabel: "券商连接",
    tags: ["Interactive Brokers", "只读快照", "保证金核验", "持仓穿透", "安全无交易授权"],
    details: {
      purpose:
        "安全只读地查询 Interactive Brokers（TWS / IB Gateway）连接状态与账户事实。查询账户净值、未平仓头寸、可用保证金与购买力。",
      triggerScenario: "执行期权策略前核验账户风险预算与正股底仓时。",
      keyInputs: "本地 TWS / IB Gateway 运行端口与只读 Client ID。",
      expectedOutput: "结构化账户净值、头寸汇总、未成交挂单与链路延迟健康度报告。",
      underlyingCli: "uv run python data/ib_snapshot.py snapshot",
    },
  },
  "react-router": {
    title: "React Router v8 框架开发规范 (React Router · 开发态)",
    category: "dev",
    categoryLabel: "开发规范",
    tags: ["React Router 8", "Framework Mode", "SSR 规范", "严格类型安全"],
    details: {
      purpose:
        "为前端提供 React Router Framework Mode 架构的最佳实践指导。规范服务端 Loader、Action 纯数据返回、严格 TypeScript 类型推导与 shadcn 组件集成。",
      triggerScenario: "新增前端路由页面、重构数据流或优化 SSR 渲染首屏性能时参考。",
      keyInputs: "React Router 项目源码结构、Route.ComponentProps 生成规范。",
      expectedOutput: "无 Hydration 报错、无 @ts-ignore、严格符合 SSR 标准的前端代码。",
      underlyingCli: "cd frontend && bun run check:quick",
    },
  },
};

function parseYamlFrontmatter(content: string): {
  name?: string;
  description?: string;
  body: string;
} {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return { body: content };

  const frontmatterStr = match[1];
  const body = match[2];

  let name: string | undefined;
  let description: string | undefined;

  for (const line of frontmatterStr.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("name:")) {
      name = trimmed.slice(5).trim();
    } else if (trimmed.startsWith("description:")) {
      description = trimmed.slice(12).trim();
    }
  }

  return { name, description, body };
}

function getProjectSkillsDirectory(): string {
  const root = getProjectRoot();
  const canonicalDir = path.join(root, ".agents", "skills");
  if (fsSync.existsSync(canonicalDir)) return canonicalDir;
  return path.join(root, ".agent", "skills");
}

export function getAppSkillsDirectory(): string {
  return path.join(getDataDir(), "app-skills");
}

async function copySkillSupportEntries(srcDir: string, dstDir: string): Promise<void> {
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (
      entry.name === "SKILL.md" ||
      entry.name === "SKILL.md.disabled" ||
      entry.name === "__pycache__" ||
      entry.name.endsWith(".pyc")
    ) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      await fs.mkdir(dstPath, { recursive: true });
      await copySkillSupportEntries(srcPath, dstPath);
    } else if (entry.isFile()) {
      const content = await fs.readFile(srcPath);
      await fs.writeFile(dstPath, content);
    }
  }
}

async function syncAppSkillsFromProject(): Promise<string> {
  const projectSkillsDir = getProjectSkillsDirectory();
  const appSkillsDir = getAppSkillsDirectory();
  await fs.mkdir(appSkillsDir, { recursive: true });

  for (const devSkillId of PROJECT_DEV_ONLY_SKILLS) {
    await fs.rm(path.join(appSkillsDir, devSkillId), { recursive: true, force: true });
  }

  if (!fsSync.existsSync(projectSkillsDir)) {
    return appSkillsDir;
  }

  const entries = await fs.readdir(projectSkillsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const skillId = entry.name;
    if (PROJECT_DEV_ONLY_SKILLS.has(skillId)) continue;

    const srcDir = path.join(projectSkillsDir, skillId);
    const srcEnabledPath = path.join(srcDir, "SKILL.md");
    const srcDisabledPath = path.join(srcDir, "SKILL.md.disabled");
    const srcMdPath = fsSync.existsSync(srcEnabledPath)
      ? srcEnabledPath
      : fsSync.existsSync(srcDisabledPath)
        ? srcDisabledPath
        : null;
    if (!srcMdPath) continue;

    const dstDir = path.join(appSkillsDir, skillId);
    await fs.mkdir(dstDir, { recursive: true });
    const dstEnabledPath = path.join(dstDir, "SKILL.md");
    const dstDisabledPath = path.join(dstDir, "SKILL.md.disabled");
    const keepDisabled = fsSync.existsSync(dstDisabledPath) && !fsSync.existsSync(dstEnabledPath);

    const content = await fs.readFile(srcMdPath, "utf-8");
    await fs.writeFile(keepDisabled ? dstDisabledPath : dstEnabledPath, content, "utf-8");
    await copySkillSupportEntries(srcDir, dstDir);
  }

  return appSkillsDir;
}

export async function getSkillsList(): Promise<SkillItem[]> {
  const skillsDir = await syncAppSkillsFromProject();

  if (!fsSync.existsSync(skillsDir)) {
    return [];
  }

  const entries = await fs.readdir(skillsDir, { withFileTypes: true });
  const items: SkillItem[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillId = entry.name;
    if (PROJECT_DEV_ONLY_SKILLS.has(skillId)) continue;
    const dirPath = path.join(skillsDir, skillId);

    const enabledPath = path.join(dirPath, "SKILL.md");
    const disabledPath = path.join(dirPath, "SKILL.md.disabled");

    let isEnabled = true;
    let mdFilePath = enabledPath;

    if (fsSync.existsSync(enabledPath)) {
      isEnabled = true;
      mdFilePath = enabledPath;
    } else if (fsSync.existsSync(disabledPath)) {
      isEnabled = false;
      mdFilePath = disabledPath;
    } else {
      continue;
    }

    try {
      const rawMarkdown = await fs.readFile(mdFilePath, "utf-8");
      const { name, description } = parseYamlFrontmatter(rawMarkdown);

      const meta = SKILL_METADATA_MAP[skillId] || {
        title: name || skillId,
        category: "research" as SkillCategory,
        categoryLabel: "投研分析",
        tags: [skillId],
        details: {
          purpose: description || "项目智能体技能",
          triggerScenario: "相关工作流任务",
          keyInputs: "项目既有数据与配置",
          expectedOutput: "结构化结果输出",
          underlyingCli: "",
        },
      };

      items.push({
        id: skillId,
        name: name || skillId,
        title: meta.title,
        description: description || meta.details.purpose,
        category: meta.category,
        categoryLabel: meta.categoryLabel,
        enabled: isEnabled,
        rawMarkdown,
        cliSnippet: meta.details.underlyingCli,
        tags: meta.tags,
        details: meta.details,
      });
    } catch {
      // ignore read error
    }
  }

  const priorityOrder = [
    "thesis",
    "analyst",
    "earnings",
    "options-advisor",
    "moomoo-options",
    "short-term-options",
    "weekly-income-options",
    "ib-skill",
  ];

  return items.sort((a, b) => {
    if (a.enabled !== b.enabled) {
      return a.enabled ? -1 : 1;
    }
    const idxA = priorityOrder.indexOf(a.id);
    const idxB = priorityOrder.indexOf(b.id);
    const orderA = idxA === -1 ? 999 : idxA;
    const orderB = idxB === -1 ? 999 : idxB;
    return orderA - orderB;
  });
}

export async function toggleSkillStatus(
  skillId: string,
  targetEnabled: boolean,
): Promise<{ success: boolean; error?: string }> {
  const cleanSkillId = typeof skillId === "string" ? skillId.trim() : "";
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(cleanSkillId) || cleanSkillId.includes("..")) {
    return { success: false, error: `非法技能 ID: ${cleanSkillId}` };
  }

  if (PROJECT_DEV_ONLY_SKILLS.has(cleanSkillId)) {
    return { success: false, error: `开发态项目技能受保护，不支持在 APP 中修改: ${cleanSkillId}` };
  }

  const appSkillsDir = await syncAppSkillsFromProject();
  const resolvedRoot = fsSync.realpathSync(appSkillsDir);
  const dirPath = path.resolve(resolvedRoot, cleanSkillId);
  if (dirPath !== resolvedRoot && !dirPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    return { success: false, error: `非法技能路径: ${cleanSkillId}` };
  }

  try {
    if (!fsSync.existsSync(dirPath)) {
      return { success: false, error: `技能目录不存在: ${cleanSkillId}` };
    }
    const realDirPath = fsSync.realpathSync(dirPath);
    if (!realDirPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      return { success: false, error: `非法技能路径: ${cleanSkillId}` };
    }

    const enabledPath = path.join(realDirPath, "SKILL.md");
    const disabledPath = path.join(realDirPath, "SKILL.md.disabled");

    if (targetEnabled) {
      if (fsSync.existsSync(disabledPath)) {
        await fs.rename(disabledPath, enabledPath);
      }
    } else {
      if (fsSync.existsSync(enabledPath)) {
        await fs.rename(enabledPath, disabledPath);
      }
    }
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, error: message };
  }
}
