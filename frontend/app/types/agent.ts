export type ToolResult = {
  callId: string;
  status: "success" | "error" | "cancelled";
  result: unknown;
  elapsedMs: number;
  completedAt?: string;
};

export type RunStatus = "running" | "waiting_approval" | "done" | "error" | "cancelled";

export const AGENT_CLI_LABELS = { agy: "Agy", codex: "Codex" } satisfies Record<AgentCli, string>;

export type UIItem =
  | {
      kind: "message";
      role: "user" | "assistant";
      runId?: string;
      cli?: AgentCli;
      model?: string;
      modelLabel?: string;
      effort?: string;
      content: string;
      createdAt: string;
      thinking?: string | null;
      isStreaming?: boolean;
    }
  | {
      kind: "tool_card";
      callId: string;
      skillId: string;
      actionId: string;
      args: unknown;
      createdAt: string;
      result?: ToolResult;
    };

export interface OptionsStrategyLeg {
  strike: string;
  expiry: string;
  bid?: string;
  ask?: string;
}

export interface OptionsCandidate {
  identifier?: string;
  quantity?: number;
  short_leg?: OptionsStrategyLeg;
  long_leg?: OptionsStrategyLeg;
  conservative_credit_usd?: string;
  max_profit_usd?: string;
  max_loss_usd?: string;
  breakeven_at_expiry?: string;
  budget_fraction?: string;
  buffer_fraction?: string;
}

export interface OptionsStrategyData {
  symbol: string;
  strategy: string;
  status: "CANDIDATE" | "WATCH" | "BLOCKED" | string;
  data_mode?: string;
  rules_version?: string;
  input_snapshot_id?: string;
  primary_candidate?: OptionsCandidate | null;
  matched_rules?: string[];
  why_not_other_structures?: string[];
  warnings?: string[];
  next_checks?: string[];
  analysis_elapsed_seconds?: number;
}

export const DEFAULT_SKILLS: SkillManifest[] = [
  {
    id: "options-advisor",
    displayName: "options-advisor",
    description:
      "美股/ETF 期权策略顾问（Put Credit Spread、Protective Put、LEAP Call）。调用 v2 Python CLI 计算合约、预算与风险。",
    icon: "⚡",
    examplePrompt: "/options-advisor 帮我扫描 NVDA 和 TSLA 的 Put Credit Spread 策略与预算",
    actions: [],
    riskLevel: "read",
  },
  {
    id: "earnings",
    displayName: "earnings",
    description:
      "获取并总结财报电话会议，输出可复用的有原文引用的指引、业务动能和风险摘要；财务数字通过 DataProvider（omdo API / FixtureProvider）获取与对账。",
    icon: "📑",
    examplePrompt: "/earnings 总结 NVDA 最新财报电话会议要点与业务指引",
    actions: [],
    riskLevel: "read",
  },
  {
    id: "analyst",
    displayName: "analyst",
    description:
      "生成行业投资研究；SaaS v6 与 Big Tech v2 专家使用 Python 生成 SEC 财务比较表，结合 earnings 背景与估值情景。",
    icon: "📊",
    examplePrompt: "/analyst 对比 MSFT 与 GOOGL 最新财报表现与估值",
    actions: [],
    riskLevel: "read",
  },
  {
    id: "thesis",
    displayName: "thesis",
    description:
      "提炼与追踪标的投资主线 (Investment Thesis)；输出结构化 JSON 数据契约与量化主线强度评分。",
    icon: "🎯",
    examplePrompt: "/thesis 提炼与追踪 AAPL 核心投资主线与动量评分",
    actions: [],
    riskLevel: "read",
  },
  {
    id: "ib-skill",
    displayName: "ib-skill",
    description: "Interactive Brokers 只读连接状态诊断与账户持仓快照。不用于未授权交易与下单。",
    icon: "🛡️",
    examplePrompt: "/ib-skill 检查 IBKR Gateway 连接状态与账户持仓快照",
    actions: [],
    riskLevel: "read",
  },
];
