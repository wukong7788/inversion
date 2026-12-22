import type { OptionsStrategyData, ToolResult, UIItem } from "~/types/agent";

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function isStringArray(val: unknown): boolean {
  return Array.isArray(val) && val.every((item) => typeof item === "string");
}

function isLegShape(val: unknown): boolean {
  return isRecord(val) && typeof val.strike === "string" && typeof val.expiry === "string";
}

function isValidStrategyCandidate(target: unknown): target is OptionsStrategyData {
  if (!isRecord(target)) return false;
  if (
    typeof target.symbol !== "string" ||
    !target.symbol.trim() ||
    typeof target.strategy !== "string" ||
    typeof target.status !== "string"
  ) {
    return false;
  }
  if (target.primary_candidate !== undefined && target.primary_candidate !== null) {
    if (!isRecord(target.primary_candidate)) return false;
    if (
      target.primary_candidate.short_leg !== undefined &&
      !isLegShape(target.primary_candidate.short_leg)
    ) {
      return false;
    }
    if (
      target.primary_candidate.long_leg !== undefined &&
      !isLegShape(target.primary_candidate.long_leg)
    ) {
      return false;
    }
  }
  if (target.matched_rules !== undefined && !isStringArray(target.matched_rules)) return false;
  if (target.next_checks !== undefined && !isStringArray(target.next_checks)) return false;
  if (
    target.why_not_other_structures !== undefined &&
    !isStringArray(target.why_not_other_structures)
  ) {
    return false;
  }
  return true;
}

/**
 * Safely parses and validates options strategy output from tool results or CLI stdout.
 */
export function parseOptionsStrategy(rawResult: unknown): OptionsStrategyData | null {
  if (!rawResult) return null;

  let parsed: unknown = rawResult;
  if (typeof rawResult === "string") {
    try {
      parsed = JSON.parse(rawResult);
    } catch {
      return null;
    }
  }

  if (!isRecord(parsed)) {
    return null;
  }

  // Check data.result.symbols[0]
  if (
    isRecord(parsed.result) &&
    Array.isArray(parsed.result.symbols) &&
    parsed.result.symbols.length > 0
  ) {
    const first = parsed.result.symbols[0];
    if (isRecord(first)) {
      const target = isRecord(first.result_obj) ? first.result_obj : first;
      if (isValidStrategyCandidate(target)) return target;
    }
  }

  // Check data.symbols[0]
  if (Array.isArray(parsed.symbols) && parsed.symbols.length > 0) {
    const first = parsed.symbols[0];
    if (isRecord(first)) {
      const target = isRecord(first.result_obj) ? first.result_obj : first;
      if (isValidStrategyCandidate(target)) return target;
    }
  }

  // Check data.result_obj
  if (isRecord(parsed.result_obj) && isValidStrategyCandidate(parsed.result_obj)) {
    return parsed.result_obj;
  }

  // Direct candidate object
  if (isValidStrategyCandidate(parsed)) {
    return parsed;
  }

  return null;
}

/**
 * Summarizes arbitrary value into a short readable string.
 */
export function summarize(value: unknown): string {
  if (value == null) return "null";
  if (typeof value === "string") return value.length > 80 ? value.slice(0, 80) + "…" : value;
  if (typeof value === "object") {
    const keys = Object.keys(value as object);
    if (keys.length === 0) return "{}";
    if (keys.length <= 4)
      return keys.map((k) => `${k}: ${(value as Record<string, unknown>)[k]}`).join(", ");
    return `${keys.length} keys: ${keys.slice(0, 3).join(", ")}…`;
  }
  return String(value);
}

/**
 * Format ISO date string to localized time (HH:mm:ss).
 */
export function formatTime(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

/**
 * Format ISO date string into human-friendly relative time.
 */
export function formatRelativeTime(iso: string): string {
  if (!iso) return "";
  try {
    const diff = Date.now() - new Date(iso).getTime();
    if (diff < 60000) return "刚刚";
    if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}小时前`;
    return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
  } catch {
    return iso;
  }
}

/**
 * Formats ISO date string into compact age text (e.g. 刚刚, 15m, 5h, 2d, 1mo, 1y).
 */
export function formatCompactRelativeTime(iso: string, nowMs = Date.now()): string {
  if (!iso) return "";
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "";
  const diff = Math.max(0, nowMs - timestamp);
  const minuteMs = 60_000;
  const hourMs = 3_600_000;
  const dayMs = 86_400_000;
  const monthMs = 30 * dayMs;
  const yearMs = 365 * dayMs;

  if (diff < minuteMs) return "刚刚";
  if (diff < hourMs) return `${Math.floor(diff / minuteMs)}m`;
  if (diff < dayMs) return `${Math.floor(diff / hourMs)}h`;
  if (diff < monthMs) return `${Math.floor(diff / dayMs)}d`;
  if (diff < yearMs) return `${Math.floor(diff / monthMs)}mo`;
  return `${Math.floor(diff / yearMs)}y`;
}

/**
 * Filters conversations by title or ID (internal or Agy UUID) and separates active vs archived items.
 */
export function partitionAndFilterConversations(
  conversations: ConversationSummary[],
  searchQuery = "",
  projectNamesById?: ReadonlyMap<string, string>,
): {
  isSearching: boolean;
  activeConversations: ConversationSummary[];
  archivedConversations: ConversationSummary[];
  matchedConversations: ConversationSummary[];
} {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  if (normalizedQuery) {
    const matched = conversations.filter((conv) => {
      const projectName = conv.projectId ? (projectNamesById?.get(conv.projectId) ?? "") : "";
      const haystacks = [
        conv.title,
        conv.id,
        conv.agyConversationId || "",
        conv.lastMessage || "",
        projectName,
      ];
      return haystacks.some((val) => val.toLowerCase().includes(normalizedQuery));
    });
    return {
      isSearching: true,
      activeConversations: [],
      archivedConversations: [],
      matchedConversations: matched,
    };
  }

  const activeConversations: ConversationSummary[] = [];
  const archivedConversations: ConversationSummary[] = [];
  for (const conv of conversations) {
    if (conv.archived) {
      archivedConversations.push(conv);
    } else {
      activeConversations.push(conv);
    }
  }
  return {
    isSearching: false,
    activeConversations,
    archivedConversations,
    matchedConversations: [],
  };
}

/**
 * Groups active conversations by their assigned project ID, leaving ungrouped chats separate.
 */
export function groupActiveConversationsByProject(
  activeConversations: ConversationSummary[],
  projects: AgentProject[],
): {
  projectGroups: Array<{ project: AgentProject; conversations: ConversationSummary[] }>;
  ungroupedConversations: ConversationSummary[];
} {
  const projectMap = new Map<string, AgentProject>();
  const buckets = new Map<string, ConversationSummary[]>();
  for (const project of projects) {
    projectMap.set(project.id, project);
    buckets.set(project.id, []);
  }
  const ungroupedConversations: ConversationSummary[] = [];
  for (const conv of activeConversations) {
    if (conv.projectId && projectMap.has(conv.projectId)) {
      buckets.get(conv.projectId)!.push(conv);
    } else {
      ungroupedConversations.push(conv);
    }
  }
  return {
    projectGroups: projects.map((project) => ({
      project,
      conversations: buckets.get(project.id) || [],
    })),
    ungroupedConversations,
  };
}

/**
 * Transforms an array of AgentEvent items into sorted UI items.
 */
export function eventsToUIItems(events: AgentEvent[]): UIItem[] {
  const items: UIItem[] = [];
  const toolResults = new Map<string, ToolResult>();
  const toolCardIndexByCallId = new Map<string, number>();
  for (const e of events) {
    if (e.type === "tool_result") {
      toolResults.set(e.callId, e);
    }
  }
  for (const e of events) {
    if (e.type === "message") {
      items.push({
        kind: "message",
        role: e.role,
        runId: e.runId,
        cli: normalizeReplyCli(e.cli),
        model: e.model,
        modelLabel: e.modelLabel,
        effort: e.effort,
        content: e.content,
        thinking: e.thinking || null,
        createdAt: e.createdAt,
      });
    } else if (e.type === "tool_call") {
      const existingIdx = e.callId ? toolCardIndexByCallId.get(e.callId) : undefined;
      if (existingIdx !== undefined) {
        const existing = items[existingIdx];
        if (existing && existing.kind === "tool_card") {
          items[existingIdx] = {
            ...existing,
            args: e.args ?? existing.args,
            result: toolResults.get(e.callId) ?? existing.result,
          };
        }
        continue;
      }
      if (e.callId) {
        toolCardIndexByCallId.set(e.callId, items.length);
      }
      items.push({
        kind: "tool_card",
        callId: e.callId,
        skillId: e.skillId,
        actionId: e.actionId,
        args: e.args,
        createdAt: e.createdAt,
        result: toolResults.get(e.callId),
      });
    }
  }
  return items;
}

function normalizeReplyCli(value: unknown): AgentCli | undefined {
  return value === "agy" || value === "codex" ? value : undefined;
}

function isMatchingStreamingAssistant(
  item: UIItem,
  runId?: string,
): item is Extract<UIItem, { kind: "message" }> {
  return (
    item.kind === "message" &&
    item.role === "assistant" &&
    Boolean(item.isStreaming) &&
    (!runId || !item.runId || item.runId === runId)
  );
}

function stripStreamingAssistantsForRun(
  items: UIItem[],
  runId?: string,
): { rest: UIItem[]; lastMatch: Extract<UIItem, { kind: "message" }> | null } {
  const rest: UIItem[] = [];
  let lastMatch: Extract<UIItem, { kind: "message" }> | null = null;
  for (const item of items) {
    if (isMatchingStreamingAssistant(item, runId)) {
      lastMatch = item;
    } else {
      rest.push(item);
    }
  }
  return { rest, lastMatch };
}

/**
 * Incrementally reduces live Agent IPC events into chat UI items without
 * duplicating streamed assistant responses across tool steps or when the final message event arrives.
 */
export function applyAgentEventToUIItems(prev: UIItem[], event: AgentEvent): UIItem[] {
  if (event.type === "thinking") {
    const last = prev[prev.length - 1];
    if (last && isMatchingStreamingAssistant(last, event.runId)) {
      return [
        ...prev.slice(0, -1),
        {
          ...last,
          runId: event.runId ?? last.runId,
          cli: normalizeReplyCli(event.cli) ?? last.cli,
          model: event.model ?? last.model,
          modelLabel: event.modelLabel ?? last.modelLabel,
          effort: event.effort ?? last.effort,
          thinking: event.accumulated,
          isStreaming: true,
        },
      ];
    }
    const { rest, lastMatch } = stripStreamingAssistantsForRun(prev, event.runId);
    return [
      ...rest,
      {
        kind: "message",
        role: "assistant",
        runId: event.runId ?? lastMatch?.runId,
        cli: normalizeReplyCli(event.cli) ?? lastMatch?.cli,
        model: event.model ?? lastMatch?.model,
        modelLabel: event.modelLabel ?? lastMatch?.modelLabel,
        effort: event.effort ?? lastMatch?.effort,
        content: "",
        thinking: event.accumulated,
        createdAt: event.createdAt ?? lastMatch?.createdAt ?? "",
        isStreaming: true,
      },
    ];
  }

  if (event.type === "token") {
    const last = prev[prev.length - 1];
    if (last && isMatchingStreamingAssistant(last, event.runId)) {
      return [
        ...prev.slice(0, -1),
        {
          ...last,
          runId: event.runId ?? last.runId,
          cli: normalizeReplyCli(event.cli) ?? last.cli,
          model: event.model ?? last.model,
          modelLabel: event.modelLabel ?? last.modelLabel,
          effort: event.effort ?? last.effort,
          content: event.accumulated,
          isStreaming: true,
        },
      ];
    }
    const { rest, lastMatch } = stripStreamingAssistantsForRun(prev, event.runId);
    return [
      ...rest,
      {
        kind: "message",
        role: "assistant",
        runId: event.runId ?? lastMatch?.runId,
        cli: normalizeReplyCli(event.cli) ?? lastMatch?.cli,
        model: event.model ?? lastMatch?.model,
        modelLabel: event.modelLabel ?? lastMatch?.modelLabel,
        effort: event.effort ?? lastMatch?.effort,
        content: event.accumulated,
        thinking: lastMatch?.thinking ?? null,
        createdAt: event.createdAt ?? lastMatch?.createdAt ?? "",
        isStreaming: true,
      },
    ];
  }

  if (event.type === "message") {
    if (event.role === "assistant") {
      const { rest, lastMatch } = stripStreamingAssistantsForRun(prev, event.runId);
      return [
        ...rest,
        {
          kind: "message",
          role: "assistant",
          runId: event.runId ?? lastMatch?.runId,
          cli: normalizeReplyCli(event.cli) ?? lastMatch?.cli,
          model: event.model ?? lastMatch?.model,
          modelLabel: event.modelLabel ?? lastMatch?.modelLabel,
          effort: event.effort ?? lastMatch?.effort,
          content: event.content,
          thinking: event.thinking ?? lastMatch?.thinking ?? null,
          createdAt: event.createdAt,
          isStreaming: false,
        },
      ];
    }
    return [
      ...prev,
      {
        kind: "message",
        role: event.role,
        runId: event.runId,
        cli: normalizeReplyCli(event.cli),
        model: event.model,
        modelLabel: event.modelLabel,
        effort: event.effort,
        content: event.content,
        thinking: event.thinking ?? null,
        createdAt: event.createdAt,
        isStreaming: false,
      },
    ];
  }

  if (event.type === "tool_call") {
    const existingIdx = prev.findIndex(
      (item) => item.kind === "tool_card" && item.callId === event.callId,
    );
    if (existingIdx !== -1) {
      const existing = prev[existingIdx];
      if (existing?.kind === "tool_card" && event.args !== undefined) {
        const next = [...prev];
        next[existingIdx] = { ...existing, args: event.args };
        return next;
      }
      return prev;
    }
    return [
      ...prev,
      {
        kind: "tool_card",
        callId: event.callId,
        skillId: event.skillId,
        actionId: event.actionId,
        args: event.args,
        createdAt: event.createdAt,
      },
    ];
  }

  if (event.type === "tool_result") {
    return prev.map((item) =>
      item.kind === "tool_card" && item.callId === event.callId
        ? {
            ...item,
            result: {
              callId: event.callId,
              status: event.status,
              result: event.result,
              elapsedMs: event.elapsedMs,
              completedAt: event.completedAt,
            },
          }
        : item,
    );
  }

  if (
    event.type === "run_status" &&
    (event.status === "done" || event.status === "error" || event.status === "cancelled")
  ) {
    let changed = false;
    const next = prev.map((item) => {
      if (
        item.kind === "message" &&
        item.role === "assistant" &&
        item.isStreaming &&
        (!event.runId || !item.runId || item.runId === event.runId)
      ) {
        changed = true;
        return { ...item, isStreaming: false };
      }
      return item;
    });
    return changed ? next : prev;
  }

  return prev;
}

/**
 * Reconstructs chat UI items when restoring or switching back to a conversation,
 * reattaching any live in-flight streaming response from an active background run.
 */
export function restoreConversationItems(
  events: AgentEvent[],
  activeRun?: AgentActiveRunSnapshot | null,
): UIItem[] {
  let items = eventsToUIItems(events);
  if (!activeRun || activeRun.status !== "running") {
    return items;
  }
  const hasThinking = Boolean(activeRun.streamingThinking);
  const hasText = Boolean(activeRun.streamingText);
  if (hasThinking) {
    items = applyAgentEventToUIItems(items, {
      type: "thinking",
      runId: activeRun.runId,
      cli: activeRun.cli,
      model: activeRun.model,
      modelLabel: activeRun.modelLabel,
      effort: activeRun.effort,
      delta: activeRun.streamingThinking || "",
      accumulated: activeRun.streamingThinking || "",
      createdAt: activeRun.createdAt,
    });
  }
  if (hasText) {
    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: activeRun.runId,
      cli: activeRun.cli,
      model: activeRun.model,
      modelLabel: activeRun.modelLabel,
      effort: activeRun.effort,
      delta: activeRun.streamingText || "",
      accumulated: activeRun.streamingText || "",
      createdAt: activeRun.createdAt,
    });
  }
  return items;
}

const APP_EXCLUDED_DEV_SKILL_IDS = new Set(["code-review", "react-router"]);

/**
 * Filters out repository/IDE engineering skills that do not belong in the
 * Inversion desktop app's runtime skill picker.
 */
export function filterAppSkills(skills: SkillManifest[]): SkillManifest[] {
  return skills.filter((skill) => {
    const id = skill.id.trim().toLowerCase();
    const displayName = skill.displayName.trim().toLowerCase();
    return !APP_EXCLUDED_DEV_SKILL_IDS.has(id) && !APP_EXCLUDED_DEV_SKILL_IDS.has(displayName);
  });
}
