export const DEFAULT_AGENT_MODEL_ID = "gemini-4-hydrogen";
export const DEFAULT_AGENT_MODEL_LABEL = "Gemini 4 Hydrogen";
export const AGENT_MODEL_STORAGE_KEY = "agent_agy_model";
export const DEFAULT_AGENT_EFFORT: AgentReasoningEffort = "medium";
export const AGENT_EFFORT_STORAGE_KEY = "agent_reasoning_effort";

const VALID_EFFORTS = new Set<AgentReasoningEffort>(["low", "medium", "high", "xhigh"]);
const LEGACY_MODEL_LABELS = new Set(["default", "gemini-3.8-flash", "Gemini 3.8 Flash"]);

export interface AgentModelOption {
  id: string;
  label: string;
  desc: string;
}

export const AGENT_MODEL_OPTIONS: AgentModelOption[] = [
  {
    id: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    desc: "默认主力模型，兼顾速度与推理",
  },
  {
    id: "gemini-4-neon",
    label: "Gemini 4 Neon",
    desc: "新一代高性能模型（支持 Low–XHigh）",
  },
  {
    id: "gemini-4-argon",
    label: "Gemini 4 Argon",
    desc: "轻量高速模型（Low–High）",
  },
  {
    id: "gemini-4-carbon",
    label: "Gemini 4 Carbon",
    desc: "深度推理模型（Low–High）",
  },
];

const AGENT_MODEL_LABELS: Record<string, string> = Object.fromEntries(
  AGENT_MODEL_OPTIONS.map((opt) => [opt.id, opt.label]),
);

export const AGENT_EFFORT_LABELS: Record<AgentReasoningEffort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
};

export interface AgentEffortOption {
  value: AgentReasoningEffort;
  label: string;
  desc: string;
}

export const AGENT_EFFORT_OPTIONS: AgentEffortOption[] = [
  {
    value: "medium",
    label: "Medium (默认 · 标准)",
    desc: "推荐默认配置，兼顾推理深度与响应速度",
  },
  {
    value: "high",
    label: "High (深度推演)",
    desc: "更深推理预算，适用于复杂投研与期权计算",
  },
  {
    value: "xhigh",
    label: "XHigh (极限思考)",
    desc: "官方 Extra 档位，最大推理预算，适用于复杂多腿与深度排错",
  },
  {
    value: "low",
    label: "Low (极速)",
    desc: "最小思考延迟，适合快速问答",
  },
];

/**
 * Normalizes persisted or incoming reasoning effort values to official Antigravity CLI tiers.
 * Legacy "max" and UI label "extra" are migrated to "xhigh".
 */
export function normalizeAgentEffort(rawEffort: string | null | undefined): AgentReasoningEffort {
  const value = String(rawEffort ?? "")
    .trim()
    .toLowerCase();
  if (value === "max" || value === "extra") {
    return "xhigh";
  }
  return VALID_EFFORTS.has(value as AgentReasoningEffort)
    ? (value as AgentReasoningEffort)
    : DEFAULT_AGENT_EFFORT;
}

/**
 * Normalizes persisted or incoming Agy model IDs, falling back to gemini-4-hydrogen for legacy/empty values.
 */
export function normalizeAgentModelId(rawModel: string | null | undefined): string {
  const value = String(rawModel ?? "").trim();
  if (!value || LEGACY_MODEL_LABELS.has(value)) {
    return DEFAULT_AGENT_MODEL_ID;
  }
  return value;
}

/**
 * Resolves the display model name for the Agent Chat selector, defaulting to Gemini 4 Hydrogen.
 */
export function resolveAgentModelLabel(
  status: Pick<AgentRuntimeStatus, "model"> | null,
  selectedModelId?: string | null,
): string {
  const override = selectedModelId?.trim();
  if (override && !LEGACY_MODEL_LABELS.has(override)) {
    return AGENT_MODEL_LABELS[override] || override;
  }
  const model = status?.model?.trim();
  if (!model || LEGACY_MODEL_LABELS.has(model)) {
    return DEFAULT_AGENT_MODEL_LABEL;
  }
  return AGENT_MODEL_LABELS[model] || model;
}

/**
 * Resolves a human-readable model label for an assistant reply header.
 */
export function formatAgentModelLabel(
  model?: string | null,
  modelLabel?: string | null,
): string | null {
  const labelOverride = modelLabel?.trim();
  if (labelOverride) {
    return AGENT_MODEL_LABELS[labelOverride] || labelOverride;
  }
  const rawModel = model?.trim();
  if (!rawModel) {
    return null;
  }
  return AGENT_MODEL_LABELS[rawModel] || rawModel;
}

/**
 * Formats reasoning effort tiers (e.g. "xhigh" -> "XHigh") for assistant reply headers.
 */
export function formatAgentEffortLabel(effort?: string | null): string | null {
  const rawEffort = effort?.trim();
  if (!rawEffort) {
    return null;
  }
  const lowered = rawEffort.toLowerCase();
  if (lowered === "max" || lowered === "extra" || lowered === "xhigh") {
    return AGENT_EFFORT_LABELS.xhigh;
  }
  if (VALID_EFFORTS.has(lowered as AgentReasoningEffort)) {
    return AGENT_EFFORT_LABELS[lowered as AgentReasoningEffort];
  }
  return `${rawEffort[0].toUpperCase()}${rawEffort.slice(1)}`;
}
