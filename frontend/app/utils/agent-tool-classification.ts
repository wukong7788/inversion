import {
  classifyToolCall as classifySharedToolCall,
  extractMoomooCliAction as extractSharedMoomooCliAction,
} from "../../../electron/lib/agent-tool-classifier.mjs";

export type ToolProviderKind =
  | "ibkr_mcp"
  | "longbridge_mcp"
  | "robinhood_mcp"
  | "moomoo_cli"
  | "other";

export interface ClassifiedToolCall {
  provider: ToolProviderKind;
  displaySkillId: string;
  displayActionId: string;
}

/**
 * Extracts normalized Moomoo CLI subcommand(s) from a shell command string.
 * Delegates to the shared classifier so Electron and Frontend stay aligned.
 */
export function extractMoomooCliAction(commandText: string): string | null {
  return extractSharedMoomooCliAction(commandText);
}

/**
 * Classifies an agent tool call into `ibkr_mcp`, `moomoo_cli`, or `other`,
 * deriving display skill/action identifiers for timelines and summaries.
 */
export function classifyToolCall(toolCall: {
  skillId?: string;
  actionId?: string;
  args?: unknown;
  provider?: ToolProviderKind;
  displaySkillId?: string;
  displayActionId?: string;
}): ClassifiedToolCall {
  return classifySharedToolCall(toolCall);
}

export function formatToolDisplayName(skillId: string, actionId: string, args?: unknown): string {
  const { displaySkillId, displayActionId } = classifyToolCall({ skillId, actionId, args });
  if (displaySkillId && displayActionId && displaySkillId !== displayActionId) {
    return `${displaySkillId} · ${displayActionId}`;
  }
  return displaySkillId || displayActionId || "tool";
}

export function formatDurationCompact(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0ms";
  if (ms >= 60_000) {
    const mins = Math.floor(ms / 60_000);
    const secs = Math.round((ms % 60_000) / 1000);
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
}

export function summarizeToolArgsInline(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const entries = Object.entries(args as Record<string, unknown>);
  if (entries.length === 0) return "";
  const compact = entries
    .slice(0, 3)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
  return compact.length > 64 ? `${compact.slice(0, 61)}...` : compact;
}

export function getToolProviderLabel(provider: ToolProviderKind): string {
  switch (provider) {
    case "ibkr_mcp":
      return "IBKR MCP";
    case "longbridge_mcp":
      return "Longbridge MCP";
    case "robinhood_mcp":
      return "Robinhood MCP";
    case "moomoo_cli":
      return "Moomoo CLI";
    default:
      return "其他工具";
  }
}

export function deriveProviderSummary(
  inspection: ConversationInspection,
): ConversationProviderSummaryItem[] {
  if (Array.isArray(inspection.providerSummary) && inspection.providerSummary.length > 0) {
    return inspection.providerSummary;
  }
  const map = new Map<
    ToolProviderKind,
    { count: number; timedCount: number; errorCount: number; totalElapsedMs: number }
  >();
  for (const call of inspection.toolCalls || []) {
    const classified = classifyToolCall(call);
    const prev = map.get(classified.provider) || {
      count: 0,
      timedCount: 0,
      errorCount: 0,
      totalElapsedMs: 0,
    };
    prev.count += 1;
    if (call.status === "error") prev.errorCount += 1;
    if (call.elapsedMs != null && Number.isFinite(call.elapsedMs)) {
      prev.timedCount += 1;
      prev.totalElapsedMs += call.elapsedMs;
    }
    map.set(classified.provider, prev);
  }
  return Array.from(map.entries())
    .map(([provider, stats]) => ({
      provider,
      count: stats.count,
      errorCount: stats.errorCount,
      totalElapsedMs: stats.totalElapsedMs,
      avgElapsedMs:
        stats.timedCount > 0 ? Math.round(stats.totalElapsedMs / stats.timedCount) : null,
    }))
    .sort((a, b) => b.totalElapsedMs - a.totalElapsedMs);
}
