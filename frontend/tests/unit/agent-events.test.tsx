import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { AgentHeader } from "~/components/agent/agent-header";
import { AssistantMessage } from "~/components/agent/assistant-message";
import { ComposerQuotePill } from "~/components/agent/composer-quote-pill";
import { ConnectorMenuPopover } from "~/components/agent/connector-menu-popover";
import { estimateConversationMenuHeight } from "~/components/agent/conversation-action-menu";
import { EmptyState } from "~/components/agent/empty-state";
import { ProjectEditorModal } from "~/components/agent/project-editor-modal";
import {
  DEFAULT_PROJECT_PROMPT_TEXT,
  DEFAULT_SYSTEM_PROMPT_TEXT,
  MAX_PROJECT_PROMPT_LENGTH,
  ProjectPromptModal,
  getNormalizedPromptLength,
  resolveSyncedModalDraft,
} from "~/components/agent/project-prompt-modal";
import {
  DeleteConversationConfirmDialog,
  SessionSidebar,
} from "~/components/agent/session-sidebar";
import {
  StepProgressCard,
  parseFocusArgs,
  parseStepChecklistArgs,
} from "~/components/agent/step-progress-card";
import { TickerGraphDrawer } from "~/components/agent/ticker-graph-drawer";
import {
  ToolCallCard,
  ToolCallGroup,
  computeToolGroupDurationMs,
  groupTimelineItems,
} from "~/components/agent/tool-call-card";
import {
  TurnNavigator,
  extractTimelineTurns,
  formatTurnPreviewText,
} from "~/components/agent/turn-navigator";
import { UserMessage } from "~/components/agent/user-message";
import {
  executeMoomooLoginAction,
  isCliUpdateResult,
  isMoomooCliStatus,
  parseMoomooLoginResult,
} from "~/hooks/use-moomoo-cli";
import type { UIItem } from "~/types/agent";
import {
  applyQuoteToSections,
  formatMessageWithQuote,
  formatMessageWithQuoteSections,
  formatSingleLineQuotePreview,
  hasSendableQuoteSections,
  normalizeQuotedText,
  parseQuotedUserMessage,
  parseQuotedUserMessageSegments,
  removeQuoteFromSections,
  shouldRemoveQuoteOnBackspace,
  type QuoteSection,
} from "~/utils/agent-quote";
import {
  applyAgentEventToUIItems,
  eventsToUIItems,
  filterAppSkills,
  restoreConversationItems,
} from "~/utils/agent-strategy-parser";
import {
  classifyToolCall,
  deriveProviderSummary,
  formatToolDisplayName,
} from "~/utils/agent-tool-classification";
import {
  buildToolInspectionMarkdown,
  formatInspectCallDurationLabel,
} from "~/components/agent/tool-inspect-modal";
import { createImeCompositionTracker, isImeComposingKeyEvent } from "~/utils/ime";

describe("applyAgentEventToUIItems", () => {
  it("merges streamed tokens and final assistant message into a single reply", () => {
    let items: UIItem[] = [];

    items = applyAgentEventToUIItems(items, {
      type: "message",
      role: "user",
      content: "查看持仓",
      createdAt: "2026-11-13T05:45:30.000Z",
    });

    items = applyAgentEventToUIItems(items, {
      type: "thinking",
      runId: "run_1",
      delta: "分析快照",
      accumulated: "分析快照",
    });

    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: "run_1",
      delta: "你好，",
      accumulated: "你好，",
    });

    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: "run_1",
      delta: "这是完整回复。",
      accumulated: "你好，这是完整回复。",
    });

    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({
      kind: "message",
      role: "assistant",
      runId: "run_1",
      content: "你好，这是完整回复。",
      thinking: "分析快照",
      isStreaming: true,
    });

    // Final message event from onComplete must update the streamed bubble instead of duplicating it
    items = applyAgentEventToUIItems(items, {
      type: "message",
      role: "assistant",
      runId: "run_1",
      content: "你好，这是完整回复。",
      thinking: "分析快照",
      createdAt: "2026-11-13T05:45:39.000Z",
    });

    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({
      kind: "message",
      role: "assistant",
      runId: "run_1",
      content: "你好，这是完整回复。",
      thinking: "分析快照",
      createdAt: "2026-11-13T05:45:39.000Z",
      isStreaming: false,
    });
  });

  it("deduplicates streamed assistant message even when legacy runtime omits runId on message event", () => {
    let items: UIItem[] = [];
    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: "run_legacy",
      delta: "partial",
      accumulated: "partial",
    });

    items = applyAgentEventToUIItems(items, {
      type: "message",
      role: "assistant",
      content: "final answer",
      createdAt: "2026-11-13T05:45:39.000Z",
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "message",
      role: "assistant",
      content: "final answer",
      isStreaming: false,
    });
  });

  it("appends assistant fallback message when no streaming tokens occurred", () => {
    let items: UIItem[] = [];
    items = applyAgentEventToUIItems(items, {
      type: "message",
      role: "assistant",
      runId: "run_err",
      content: "⚠️ Agy CLI 未找到",
      createdAt: "2026-11-13T05:46:00.000Z",
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "message",
      role: "assistant",
      content: "⚠️ Agy CLI 未找到",
      isStreaming: false,
    });
  });

  it("keeps at most one streaming assistant bubble across intervening tool calls", () => {
    let items: UIItem[] = [];
    const createdAt = "2026-11-24T12:50:40.000Z";

    items = applyAgentEventToUIItems(items, {
      type: "message",
      role: "user",
      content: "扫描短期机会",
      createdAt,
    });

    // Step 1 interim progress text
    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: "run_multi",
      cli: "agy",
      model: "gemini-4-hydrogen",
      effort: "high",
      delta: "正在后台并行运行...",
      accumulated: "正在后台并行运行...",
      stepIndex: 1,
      createdAt,
    });

    // Step 2 tool batch
    items = applyAgentEventToUIItems(items, {
      type: "tool_call",
      callId: "call_1",
      skillId: "run_command",
      actionId: "run_command",
      args: { CommandLine: "uv run ..." },
      createdAt,
    });
    items = applyAgentEventToUIItems(items, {
      type: "tool_result",
      callId: "call_1",
      status: "success",
      result: "ok",
      elapsedMs: 1200,
    });

    // Step 3 another interim progress text
    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: "run_multi",
      cli: "agy",
      model: "gemini-4-hydrogen",
      effort: "high",
      delta: "继续核实新闻...",
      accumulated: "继续核实新闻...",
      stepIndex: 3,
      createdAt,
    });

    // Never more than 1 assistant bubble while streaming across tool calls
    const midAssistantBubbles = items.filter(
      (item) => item.kind === "message" && item.role === "assistant",
    );
    expect(midAssistantBubbles).toHaveLength(1);
    expect(midAssistantBubbles[0]).toMatchObject({
      content: "继续核实新闻...",
      isStreaming: true,
    });

    // Step 4 more tools + Step 5 final tokens + final settled message
    items = applyAgentEventToUIItems(items, {
      type: "tool_call",
      callId: "call_2",
      skillId: "search_web",
      actionId: "search_web",
      args: { query: "NVDA" },
      createdAt,
    });
    items = applyAgentEventToUIItems(items, {
      type: "tool_result",
      callId: "call_2",
      status: "success",
      result: "done",
      elapsedMs: 500,
    });
    items = applyAgentEventToUIItems(items, {
      type: "token",
      runId: "run_multi",
      cli: "agy",
      model: "gemini-4-hydrogen",
      effort: "high",
      delta: "最终策略报告",
      accumulated: "最终策略报告",
      stepIndex: 5,
      createdAt,
    });
    items = applyAgentEventToUIItems(items, {
      type: "message",
      role: "assistant",
      runId: "run_multi",
      cli: "agy",
      model: "gemini-4-hydrogen",
      effort: "high",
      content: "最终策略报告",
      createdAt,
    });

    const settledAssistants = items.filter(
      (item) => item.kind === "message" && item.role === "assistant",
    );
    expect(settledAssistants).toHaveLength(1);
    expect(settledAssistants[0]).toMatchObject({
      content: "最终策略报告",
      isStreaming: false,
    });
    expect(items.filter((item) => item.kind === "tool_card")).toHaveLength(2);
    expect(items[items.length - 1]?.kind).toBe("message");
  });
});

describe("restoreConversationItems", () => {
  it("restores in-flight tool cards and active streaming bubble, then settles cleanly on completion", () => {
    const createdAt = "2026-11-24T12:50:40.000Z";
    const events: AgentEvent[] = [
      {
        type: "message",
        role: "user",
        content: "帮我扫描5-14 DTE",
        createdAt,
      },
      {
        type: "tool_call",
        callId: "run_nav_step_1",
        skillId: "run_command",
        actionId: "run_command",
        args: { CommandLine: "uv run python -m data.short_term_options scan" },
        createdAt,
      },
    ];

    let restored = restoreConversationItems(events, {
      runId: "run_nav",
      cli: "agy",
      model: "gemini-4-hydrogen",
      modelLabel: "Gemini 4 Hydrogen",
      effort: "high",
      status: "running",
      streamingText: "正在等待扫描返回...",
      streamingThinking: "分析技术指标与波动率",
      createdAt,
    });

    expect(restored.map((item) => item.kind)).toEqual(["message", "tool_card", "message"]);
    expect(restored[2]).toMatchObject({
      kind: "message",
      role: "assistant",
      runId: "run_nav",
      content: "正在等待扫描返回...",
      thinking: "分析技术指标与波动率",
      isStreaming: true,
    });

    restored = applyAgentEventToUIItems(restored, {
      type: "tool_result",
      callId: "run_nav_step_1",
      status: "success",
      result: "ok",
      elapsedMs: 2500,
    });
    restored = applyAgentEventToUIItems(restored, {
      type: "message",
      role: "assistant",
      runId: "run_nav",
      cli: "agy",
      model: "gemini-4-hydrogen",
      modelLabel: "Gemini 4 Hydrogen",
      effort: "high",
      content: "完整扫描结论",
      thinking: "分析技术指标与波动率",
      createdAt,
    });

    const assistants = restored.filter(
      (item) => item.kind === "message" && item.role === "assistant",
    );
    expect(assistants).toHaveLength(1);
    expect(assistants[0]).toMatchObject({
      content: "完整扫描结论",
      isStreaming: false,
    });
    const toolCard = restored.find((item) => item.kind === "tool_card");
    expect(toolCard?.kind === "tool_card" ? toolCard.result?.status : null).toBe("success");
  });
});

describe("AssistantMessage", () => {
  it("keeps reply provenance, model, and effort while streaming, settling, and restoring", () => {
    const createdAt = "2026-11-13T05:45:39.000Z";
    const past = eventsToUIItems([
      {
        type: "message",
        role: "assistant",
        cli: "agy",
        model: "gemini-4-neon",
        modelLabel: "Gemini 4 Neon",
        effort: "xhigh",
        content: "Earlier",
        createdAt,
      },
      { type: "message", role: "user", cli: "codex", content: "Continue", createdAt },
    ]);
    const streaming = applyAgentEventToUIItems(past, {
      type: "token",
      runId: "run_codex",
      cli: "codex",
      model: "gpt-5.4",
      modelLabel: "GPT-5.4",
      effort: "high",
      delta: "Next",
      accumulated: "Next",
      createdAt,
    });
    const final = applyAgentEventToUIItems(streaming, {
      type: "message",
      role: "assistant",
      runId: "run_codex",
      cli: "codex",
      model: "gpt-5.4",
      modelLabel: "GPT-5.4",
      effort: "high",
      content: "Next reply",
      createdAt,
    });
    expect(streaming[2]).toMatchObject({
      cli: "codex",
      model: "gpt-5.4",
      modelLabel: "GPT-5.4",
      effort: "high",
      isStreaming: true,
    });
    expect(final).toHaveLength(3);
    expect(final[0]).toMatchObject({
      cli: "agy",
      model: "gemini-4-neon",
      modelLabel: "Gemini 4 Neon",
      effort: "xhigh",
    });
    expect(final[2]).toMatchObject({
      cli: "codex",
      model: "gpt-5.4",
      modelLabel: "GPT-5.4",
      effort: "high",
      isStreaming: false,
    });

    const agyMarkup = renderToStaticMarkup(
      <AssistantMessage
        cli="agy"
        model="gemini-4-neon"
        effort="xhigh"
        createdAt={createdAt}
        content="Earlier"
      />,
    );
    expect(agyMarkup).toContain("Reply by Agy");
    expect(agyMarkup).toContain("Gemini 4 Neon · XHigh effort");

    const codexMarkup = renderToStaticMarkup(
      <AssistantMessage
        cli="codex"
        model="gpt-5.4"
        modelLabel="GPT-5.4"
        effort="high"
        createdAt={createdAt}
        content="Next reply"
      />,
    );
    expect(codexMarkup).toContain("Reply by Codex");
    expect(codexMarkup).toContain("GPT-5.4 · High effort");
  });

  it("renders markdown headings, lists, bold text, and a copy button below replies", () => {
    const completedMarkup = renderToStaticMarkup(
      <AssistantMessage
        content={"### 核心信息\n- **环境**：`live`\n- 账户净清算价值分析完毕"}
        createdAt="2026-11-13T05:45:39.000Z"
        isRunning={false}
      />,
    );
    expect(completedMarkup).toContain("<h3");
    expect(completedMarkup).toContain("<ul");
    expect(completedMarkup).toContain("<strong");
    expect(completedMarkup).toContain("<code");
    expect(completedMarkup).toContain("复制");
    expect(completedMarkup).toContain("账户净清算价值分析完毕");
    expect(completedMarkup).not.toContain("流式输出中");

    const streamingMarkup = renderToStaticMarkup(
      <AssistantMessage content="" createdAt="2026-11-13T05:45:37.000Z" isRunning={true} />,
    );
    expect(streamingMarkup).toContain("正在流式生成回复...");
    expect(streamingMarkup).toContain("流式输出中");
    expect(streamingMarkup).not.toContain("复制内容");
  });
});

describe("UserMessage", () => {
  it("renders compact user bubbles by default and reveals time, copy, and edit actions on hover", () => {
    const markup = renderToStaticMarkup(
      <UserMessage
        content="分析 NVDA 最新财报与持仓"
        createdAt="2026-11-13T05:45:30.000Z"
        onResend={() => true}
      />,
    );
    expect(markup).toContain("分析 NVDA 最新财报与持仓");
    expect(markup).toContain("px-3.5 py-2");
    expect(markup).toContain("user-message-hover-actions");
    expect(markup).toContain("hidden");
    expect(markup).toContain("group-hover/user-msg:flex");
    expect(markup).toContain("group-focus-within/user-msg:flex");
    expect(markup).toContain("复制");
    expect(markup).toContain("修改");
  });
});

describe("filterAppSkills", () => {
  it("excludes repository dev-only skills like code-review and react-router", () => {
    const filtered = filterAppSkills([
      {
        id: "options-advisor",
        displayName: "options-advisor",
        description: "Options",
        actions: [],
        riskLevel: "read",
      },
      {
        id: "code-review",
        displayName: "code-review",
        description: "Code review",
        actions: [],
        riskLevel: "read",
      },
      {
        id: "react-router",
        displayName: "react-router",
        description: "React Router",
        actions: [],
        riskLevel: "read",
      },
      {
        id: "earnings",
        displayName: "earnings",
        description: "Earnings",
        actions: [],
        riskLevel: "read",
      },
    ]);

    expect(filtered.map((s) => s.id)).toEqual(["options-advisor", "earnings"]);
  });

  it("renders read-only IBKR MCP tool badges in ConnectorMenuPopover when connected", () => {
    const html = renderToStaticMarkup(
      <ConnectorMenuPopover
        ibkrEnabled={true}
        ibkrAuth={{
          connected: true,
          expired: false,
          endpoint: "https://api.ibkr.com/v1/api/mcp-public",
          scope: "mcp.read",
          authorizedAt: "2026-11-13T10:00:00.000Z",
          expiresAt: null,
          maskedAccountId: "U1***888",
          hasRefreshToken: true,
        }}
        endpoint="https://api.ibkr.com/v1/api/mcp-public"
        hasElectron={true}
        saving={false}
        authorizing={false}
        errorMessage={null}
        mcpTools={[
          { name: "get_market_data", category: "market_data" },
          { name: "get_historical_data", category: "historical" },
        ]}
        onToggleIbkr={() => {}}
        onAuthorizeIbkr={() => {}}
        onClose={() => {}}
      />,
    );

    expect(html).toContain("已挂载 2 个 MCP 工具（支持查询与授权委托）");
    expect(html).toContain("get_market_data");
    expect(html).toContain("get_historical_data");
  });

  it("renders Moomoo CLI connection status inside ConnectorMenuPopover", () => {
    const connectedHtml = renderToStaticMarkup(
      <ConnectorMenuPopover
        ibkrEnabled={false}
        ibkrAuth={null}
        endpoint="https://api.ibkr.com/v1/api/mcp-public"
        hasElectron={true}
        saving={false}
        authorizing={false}
        errorMessage={null}
        moomooSupported={true}
        moomooUpdateSupported={true}
        moomooStatus={{
          installed: true,
          path: "/Users/tester/.moomoo/bin/moomoo",
          version: "0.5.0",
          loggedIn: true,
          expired: false,
          status: "logged_in",
          quoteEnabled: true,
          tradeEnabled: false,
          quotePermissions: ["US Option", "US Stock"],
          clientName: "Moomoo CLI",
          expiresAt: null,
          apiReachable: true,
          apiLatencyMs: 128,
          updateAvailable: true,
          latestVersion: "0.6.0",
          error: null,
          checkedAt: "2026-11-16T14:00:00.000Z",
        }}
        moomooUpdateResult={{
          ok: true,
          previousVersion: "0.5.0",
          currentVersion: "0.6.0",
          updated: true,
          upToDate: false,
          message: "Moomoo CLI 已从 v0.5.0 升级至 v0.6.0",
        }}
        onRefreshMoomoo={() => {}}
        onUpdateMoomoo={() => {}}
        onToggleIbkr={() => {}}
        onAuthorizeIbkr={() => {}}
        onClose={() => {}}
      />,
    );

    expect(connectedHtml).toContain("Moomoo CLI");
    expect(connectedHtml).toContain("已登录");
    expect(connectedHtml).toContain("v0.5.0");
    expect(connectedHtml).toContain("升级 v0.6.0");
    expect(connectedHtml).toContain("Moomoo CLI 已从 v0.5.0 升级至 v0.6.0");
    expect(connectedHtml).toContain("API 连通正常 (128 ms)");
    expect(connectedHtml).toContain("US Option, US Stock");

    const disconnectedHtml = renderToStaticMarkup(
      <ConnectorMenuPopover
        ibkrEnabled={false}
        ibkrAuth={null}
        endpoint="https://api.ibkr.com/v1/api/mcp-public"
        hasElectron={true}
        saving={false}
        authorizing={false}
        errorMessage={null}
        moomooSupported={true}
        moomooStatus={{
          installed: true,
          path: "/Users/tester/.moomoo/bin/moomoo",
          version: "0.5.0",
          loggedIn: true,
          expired: false,
          status: "logged_in",
          quoteEnabled: true,
          tradeEnabled: false,
          quotePermissions: [],
          clientName: null,
          expiresAt: null,
          apiReachable: false,
          apiLatencyMs: null,
          error: "network timeout",
          checkedAt: "2026-11-16T14:00:00.000Z",
        }}
        onRefreshMoomoo={() => {}}
        onToggleIbkr={() => {}}
        onAuthorizeIbkr={() => {}}
        onClose={() => {}}
      />,
    );

    expect(disconnectedHtml).toContain("连通异常");
    expect(disconnectedHtml).toContain("network timeout");

    const expiredHtml = renderToStaticMarkup(
      <ConnectorMenuPopover
        ibkrEnabled={false}
        ibkrAuth={null}
        endpoint="https://api.ibkr.com/v1/api/mcp-public"
        hasElectron={true}
        saving={false}
        authorizing={false}
        errorMessage={null}
        moomooSupported={true}
        moomooLoginSupported={true}
        moomooStatus={{
          installed: true,
          path: "/Users/tester/.moomoo/bin/moomoo",
          version: "0.5.0",
          loggedIn: false,
          expired: true,
          status: "expired",
          quoteEnabled: true,
          tradeEnabled: false,
          quotePermissions: [],
          clientName: null,
          expiresAt: null,
          apiReachable: false,
          apiLatencyMs: null,
          error: "Moomoo 服务端认证失效 (HTTP 401 [AUTH_INVALID])",
          checkedAt: "2026-11-23T11:00:00.000Z",
        }}
        onRefreshMoomoo={() => {}}
        onLoginMoomoo={() => {}}
        onToggleIbkr={() => {}}
        onAuthorizeIbkr={() => {}}
        onClose={() => {}}
      />,
    );

    expect(expiredHtml).toContain("重新登录");
    expect(expiredHtml).toContain("登录凭证已过期或失效");
  });

  it("folds consecutive tool calls into a collapsed ToolCallGroup and keeps args hidden by default", () => {
    const timeline: UIItem[] = [
      {
        kind: "message",
        role: "user",
        content: "查询 GOOGL 期权链",
        createdAt: "2026-11-13T07:00:00.000Z",
      },
      {
        kind: "tool_card",
        callId: "c1",
        skillId: "ibkr_readonly",
        actionId: "get_option_parameters",
        args: { symbol: "GOOGL", secretToken: "hidden_arg_value" },
        createdAt: "2026-11-13T07:00:01.000Z",
        result: {
          callId: "c1",
          status: "success",
          result: { expirations: ["20280121"] },
          elapsedMs: 1200,
        },
      },
      {
        kind: "tool_card",
        callId: "c2",
        skillId: "ibkr_readonly",
        actionId: "get_option_data",
        args: { expiration_id: "GOOGL/20280616", min_strike: 200 },
        createdAt: "2026-11-13T07:00:02.000Z",
        result: { callId: "c2", status: "success", result: { contracts: [] }, elapsedMs: 2800 },
      },
    ];

    const grouped = groupTimelineItems(timeline);
    expect(grouped).toHaveLength(2);
    expect(grouped[1].kind).toBe("tool_group");

    if (grouped[1].kind === "tool_group") {
      const groupHtml = renderToStaticMarkup(
        <ToolCallGroup items={grouped[1].items} boundaryAt={grouped[1].boundaryAt} />,
      );
      expect(groupHtml).toContain("已调用 2 次工具");
      expect(groupHtml).toContain("ibkr_readonly · get_option_parameters");
      expect(groupHtml).toContain("3.8s");
      expect(groupHtml).not.toContain("hidden_arg_value");
    }

    const cardHtml = renderToStaticMarkup(
      <ToolCallCard
        callId="c1"
        skillId="ibkr_readonly"
        actionId="get_option_parameters"
        args={{ expiration_id: "hidden_arg_payload" }}
        createdAt="2026-11-13T07:00:01.000Z"
        result={{
          callId: "c1",
          status: "success",
          result: { raw: "hidden_output" },
          elapsedMs: 1200,
        }}
      />,
    );
    expect(cardHtml).toContain("ibkr_readonly · get_option_parameters");
    expect(cardHtml).toContain("expiration_id=hidden_arg_payload");
    expect(cardHtml).toContain("1.2s");
    expect(cardHtml).toContain("›");
    expect(cardHtml).not.toContain("<pre");
    expect(cardHtml).not.toContain("hidden_output");
  });

  it("computes wall-clock merged intervals for concurrent tools and bounds legacy batches", () => {
    const concurrentDuration = computeToolGroupDurationMs([
      {
        kind: "tool_card",
        callId: "t1",
        skillId: "ibkr_readonly",
        actionId: "get_price_snapshot",
        args: {},
        createdAt: "2026-11-13T07:16:54.000Z",
        result: {
          callId: "t1",
          status: "success",
          result: "ok",
          elapsedMs: 12000,
          completedAt: "2026-11-13T07:17:06.000Z",
        },
      },
      {
        kind: "tool_card",
        callId: "t2",
        skillId: "ibkr_readonly",
        actionId: "get_price_snapshot",
        args: {},
        createdAt: "2026-11-13T07:16:56.000Z",
        result: {
          callId: "t2",
          status: "success",
          result: "ok",
          elapsedMs: 13000,
          completedAt: "2026-11-13T07:17:09.000Z",
        },
      },
      {
        kind: "tool_card",
        callId: "t3",
        skillId: "ibkr_readonly",
        actionId: "get_price_snapshot",
        args: {},
        createdAt: "2026-11-13T07:17:15.000Z",
        result: {
          callId: "t3",
          status: "success",
          result: "ok",
          elapsedMs: 5000,
          completedAt: "2026-11-13T07:17:20.000Z",
        },
      },
    ]);
    // [54..09] (15s) + [15..20] (5s) = 20s rather than 12 + 13 + 5 = 30s
    expect(concurrentDuration).toBe(20000);

    const legacyDuration = computeToolGroupDurationMs(
      [
        {
          kind: "tool_card",
          callId: "l1",
          skillId: "ibkr_readonly",
          actionId: "get_price_snapshot",
          args: {},
          createdAt: "2026-11-13T07:16:54.000Z",
          result: { callId: "l1", status: "success", result: "ok", elapsedMs: 12665 },
        },
        {
          kind: "tool_card",
          callId: "l2",
          skillId: "ibkr_readonly",
          actionId: "get_price_snapshot",
          args: {},
          createdAt: "2026-11-13T07:18:11.000Z",
          result: { callId: "l2", status: "success", result: "ok", elapsedMs: 83632 },
        },
      ],
      "2026-11-13T07:19:01.000Z",
    );
    expect(legacyDuration).toBeLessThanOrEqual(127000);
    expect(legacyDuration).toBeGreaterThan(50000);
  });

  it("formats and parses quoted follow-up messages cleanly", () => {
    expect(normalizeQuotedText("  第一行\r\n\r\n\r\n第二行  ")).toBe("第一行\n\n第二行");

    const prompt = formatMessageWithQuote("为什么看好 2028-01 到期日？", {
      role: "assistant",
      text: "GOOGL JAN2028 300 C 隐含波动率较低\n适合替代正股杠杆",
    });
    expect(prompt).toBe(
      "> GOOGL JAN2028 300 C 隐含波动率较低\n> 适合替代正股杠杆\n\n为什么看好 2028-01 到期日？",
    );

    expect(parseQuotedUserMessage(prompt)).toEqual({
      quote: "GOOGL JAN2028 300 C 隐含波动率较低\n适合替代正股杠杆",
      body: "为什么看好 2028-01 到期日？",
    });

    // Standalone blockquote without follow-up body should not collapse into quote-only metadata
    expect(parseQuotedUserMessage("> 单独一段引用")).toEqual({
      quote: null,
      body: "> 单独一段引用",
    });
  });

  it("formats, parses and renders multi-quote sections with interspersed comments cleanly", () => {
    const sections: QuoteSection[] = [
      {
        id: "s1",
        quote: { role: "assistant", text: "第一处引用：NVDA Put Debit Spread" },
        comment: "这里我的评论是成本控制得当",
      },
      {
        id: "s2",
        quote: { role: "assistant", text: "第二处引用：GOOGL JAN2028 300C" },
        comment: "这里补充说明一下流动性要求",
      },
    ];

    const formatted = formatMessageWithQuoteSections(sections);
    expect(formatted).toBe(
      "> 第一处引用：NVDA Put Debit Spread\n\n这里我的评论是成本控制得当\n\n> 第二处引用：GOOGL JAN2028 300C\n\n这里补充说明一下流动性要求",
    );

    const parsedSegments = parseQuotedUserMessageSegments(formatted);
    expect(parsedSegments).toEqual([
      {
        quote: "第一处引用：NVDA Put Debit Spread",
        body: "这里我的评论是成本控制得当",
      },
      {
        quote: "第二处引用：GOOGL JAN2028 300C",
        body: "这里补充说明一下流动性要求",
      },
    ]);

    // Renders multiple segments in UserMessage with subtle dividers
    const userMarkup = renderToStaticMarkup(
      <UserMessage content={formatted} createdAt="2026-11-13T08:00:00.000Z" />,
    );
    expect(userMarkup).toContain("第一处引用：NVDA Put Debit Spread");
    expect(userMarkup).toContain("这里我的评论是成本控制得当");
    expect(userMarkup).toContain("第二处引用：GOOGL JAN2028 300C");
    expect(userMarkup).toContain("这里补充说明一下流动性要求");
    expect(userMarkup).toContain("border-t border-slate-200");
  });

  it("renders quotable containers without footer quote buttons and displays quoted follow-ups", () => {
    const assistantMarkup = renderToStaticMarkup(
      <AssistantMessage
        content="建议关注 2028-06 320 C"
        createdAt="2026-11-13T07:05:00.000Z"
        isRunning={false}
      />,
    );
    expect(assistantMarkup).toContain('data-quotable-role="assistant"');
    expect(assistantMarkup).not.toContain('aria-label="引用消息"');

    const quotedUserMarkup = renderToStaticMarkup(
      <UserMessage
        content={"> 建议关注 2028-06 320 C\n\n这个行权价 Delta 大概是多少？"}
        createdAt="2026-11-13T07:05:10.000Z"
      />,
    );
    expect(quotedUserMarkup).toContain('data-quotable-role="user"');
    expect(quotedUserMarkup).toContain("建议关注 2028-06 320 C");
    expect(quotedUserMarkup).toContain("这个行权价 Delta 大概是多少？");
    expect(quotedUserMarkup).not.toContain('aria-label="引用消息"');
  });

  it("renders compact ComposerQuotePill with hover detail tooltip and handles Backspace deletion checks", () => {
    expect(formatSingleLineQuotePreview("第一行\n  第二行  ")).toBe("第一行 第二行");
    expect(shouldRemoveQuoteOnBackspace(0, 0)).toBe(true);
    expect(shouldRemoveQuoteOnBackspace(2, 2)).toBe(false);
    expect(shouldRemoveQuoteOnBackspace(0, 3)).toBe(false);

    const pillMarkup = renderToStaticMarkup(
      <ComposerQuotePill
        quote={{
          role: "assistant",
          text: "新增 computeToolGroupDurationMs，对组内工具做时间区间合并",
        }}
        onRemove={() => {}}
      />,
    );
    expect(pillMarkup).toContain("composer-quote-pill");
    expect(pillMarkup).toContain("truncate font-medium");
    expect(pillMarkup).toContain("group-hover/quote:block");
    expect(pillMarkup).toContain("group-focus-within/quote:inline-flex");
    expect(pillMarkup).toContain("hidden");
    expect(pillMarkup).toContain("</span><button");
    expect(pillMarkup).toContain("新增 computeToolGroupDurationMs，对组内工具做时间区间合并");
  });

  it("treats active or just-ended IME composition Enter events as composing rather than send", () => {
    expect(isImeComposingKeyEvent({ nativeEvent: { isComposing: true } })).toBe(true);
    expect(isImeComposingKeyEvent({ nativeEvent: { keyCode: 229 } })).toBe(true);
    expect(isImeComposingKeyEvent({ keyCode: 229 })).toBe(true);

    const tracker = createImeCompositionTracker();
    tracker.isComposing = true;
    expect(isImeComposingKeyEvent({ nativeEvent: { isComposing: false } }, tracker, 1000)).toBe(
      true,
    );

    // Same-tick/frame keydown right after compositionend on macOS IME
    tracker.isComposing = false;
    tracker.endedAtMs = 1000;
    expect(isImeComposingKeyEvent({ nativeEvent: { isComposing: false } }, tracker, 1020)).toBe(
      true,
    );

    // Normal Enter outside IME grace window proceeds cleanly
    expect(isImeComposingKeyEvent({ nativeEvent: { isComposing: false } }, tracker, 1100)).toBe(
      false,
    );
  });

  it("renders calm Agent Alpha header by default and Codex update control inside 高级 popover", () => {
    const collapsedMarkup = renderToStaticMarkup(
      <MemoryRouter>
        <AgentHeader
          agentStatus={null}
          cli="codex"
          codexStatus={{ available: true, version: "0.165.0", models: [], error: null }}
          hasElectron
          sidebarOpen
          onToggleSidebar={() => {}}
          onToggleGraphDrawer={() => {}}
          onRefreshStatus={() => {}}
          onCheckUpdate={() => {}}
        />
      </MemoryRouter>,
    );
    expect(collapsedMarkup).toContain("Agent Alpha");
    expect(collapsedMarkup).toContain("Codex · v0.165.0");
    expect(collapsedMarkup).toContain("高级");
    expect(collapsedMarkup).toContain("Ticker Graph");
    expect(collapsedMarkup).toContain('aria-pressed="true"');
    expect(collapsedMarkup).not.toContain("🕸️");
    expect(collapsedMarkup).not.toContain("⚡");
    expect(collapsedMarkup).not.toContain("检查更新");

    const expandedMarkup = renderToStaticMarkup(
      <MemoryRouter>
        <AgentHeader
          agentStatus={null}
          cli="codex"
          codexStatus={{ available: true, version: "0.165.0", models: [], error: null }}
          hasElectron
          sidebarOpen
          defaultAdvancedOpen={true}
          onToggleSidebar={() => {}}
          onRefreshStatus={() => {}}
          onCheckUpdate={() => {}}
        />
      </MemoryRouter>,
    );
    expect(expandedMarkup).toContain("z-index:45");
    expect(expandedMarkup).toContain("检查更新");
    expect(expandedMarkup).toContain("codex update");
  });

  it("renders Project Prompt inside 高级 popover and ProjectPromptModal editor", () => {
    const headerMarkup = renderToStaticMarkup(
      <MemoryRouter>
        <AgentHeader
          agentStatus={null}
          hasElectron={true}
          sidebarOpen={true}
          defaultAdvancedOpen={true}
          hasProjectPrompt={true}
          onToggleSidebar={() => {}}
          onRefreshStatus={() => {}}
          onOpenProjectPrompt={() => {}}
        />
      </MemoryRouter>,
    );
    expect(headerMarkup).toContain("项目提示词");
    expect(headerMarkup).not.toContain("技能库");

    const modalMarkup = renderToStaticMarkup(
      <ProjectPromptModal
        isOpen={true}
        initialPrompt={DEFAULT_PROJECT_PROMPT_TEXT}
        starredSymbols={["AAPL", "NVDA"]}
        hasElectron={true}
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(modalMarkup).toContain("项目提示词");
    expect(modalMarkup).toContain("搜索结果要加入引用来源");
    expect(modalMarkup).toContain("# Inversion｜第一性原理 × 逆向红队与期权风控剧本");
    expect(modalMarkup).toContain("Stage 0");
    expect(modalMarkup).toContain("{{starred}}");
    expect(modalMarkup).toContain("+ 插入 {{starred}}");
    expect(modalMarkup).toContain("当前星标 (2): AAPL, NVDA");
    expect(modalMarkup).toContain("已启用 · 发送时实时同步");
    expect(modalMarkup).toContain("恢复默认");
    expect(modalMarkup).toContain("保存");
    expect(modalMarkup).toContain("16,000 字");
    expect(DEFAULT_PROJECT_PROMPT_TEXT.length).toBeLessThanOrEqual(MAX_PROJECT_PROMPT_LENGTH);

    const nearLimitMarkup = renderToStaticMarkup(
      <ProjectPromptModal
        isOpen={true}
        initialPrompt={"a".repeat(90)}
        maxLength={100}
        hasElectron={true}
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(nearLimitMarkup).toContain("90 / 100 字（剩余 10）");
    expect(nearLimitMarkup).toContain("text-amber-600");

    const exceededMarkup = renderToStaticMarkup(
      <ProjectPromptModal
        isOpen={true}
        initialPrompt={"a".repeat(120)}
        maxLength={100}
        hasElectron={true}
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(exceededMarkup).toContain("120 / 100 字（超出 20）");
    expect(exceededMarkup).toContain("项目提示词已超出 20 字（120 / 100 字），请精简后再保存");
    expect(exceededMarkup).toContain('role="alert"');
    expect(exceededMarkup).toContain('aria-invalid="true"');

    expect(
      resolveSyncedModalDraft({
        justOpened: true,
        isDirty: true,
        initialPrompt: "from-server",
        currentDraft: "stale",
      }),
    ).toBe("from-server");
    expect(
      resolveSyncedModalDraft({
        justOpened: false,
        isDirty: true,
        initialPrompt: "from-server",
        currentDraft: "user-typing",
      }),
    ).toBe("user-typing");
    expect(
      resolveSyncedModalDraft({
        justOpened: false,
        isDirty: false,
        initialPrompt: "from-server",
        currentDraft: "old",
      }),
    ).toBe("from-server");
    expect(getNormalizedPromptLength("  hello\r\nworld  ")).toBe(11);
    expect(MAX_PROJECT_PROMPT_LENGTH).toBe(16000);

    expect(
      renderToStaticMarkup(
        <ProjectPromptModal
          isOpen={false}
          initialPrompt={DEFAULT_PROJECT_PROMPT_TEXT}
          hasElectron={true}
          onClose={() => {}}
          onSave={async () => {}}
        />,
      ),
    ).toBe("");
  });

  it("renders SessionSidebar with compact relative age on right, hover controls, search box, and archived drawer", () => {
    const now = Date.now();
    const min15Ago = new Date(now - 15 * 60_000).toISOString();
    const monthAgo = new Date(now - 35 * 86_400_000).toISOString();

    const sidebarMarkup = renderToStaticMarkup(
      <SessionSidebar
        conversations={[
          {
            id: "conv_pinned_1",
            agyConversationId: "uuid-pinned-1234",
            replySource: "mixed",
            title: "Pinned Thesis Analysis",
            createdAt: monthAgo,
            updatedAt: monthAgo,
            messageCount: 3,
            lastMessage: "Pinned summary",
            pinned: true,
            archived: false,
            toolCallCount: 2,
          },
          {
            id: "conv_regular_2",
            agyConversationId: null,
            replySource: "codex",
            title: "Code Review Request",
            createdAt: min15Ago,
            updatedAt: min15Ago,
            messageCount: 2,
            lastMessage: "Checked",
            pinned: false,
            archived: false,
          },
          {
            id: "conv_archived_3",
            agyConversationId: null,
            title: "Archived Session",
            createdAt: monthAgo,
            updatedAt: monthAgo,
            messageCount: 1,
            lastMessage: "Old note",
            pinned: false,
            archived: true,
          },
        ]}
        activeConversationId="conv_pinned_1"
        onNewChat={() => {}}
        onSelectConversation={() => {}}
        onRenameConversation={() => {}}
        onTogglePin={() => {}}
        onToggleArchive={() => {}}
        onDeleteConversation={() => {}}
      />,
    );

    expect(sidebarMarkup).toContain("按标题或会话 ID 查询...");
    expect(sidebarMarkup).toContain("Pinned Thesis Analysis");
    expect(sidebarMarkup).toContain("Code Review Request");
    expect(sidebarMarkup).toContain(">Agy + Codex<");
    expect(sidebarMarkup).toContain(">Codex<");
    expect(sidebarMarkup).toContain('aria-label="已置顶"');
    expect(sidebarMarkup).toContain('data-testid="conversation-relative-age"');
    expect(sidebarMarkup).toContain("1mo");
    expect(sidebarMarkup).toContain("15m");
    // Hover actions hidden by default via group-hover classes; row actions consolidated into More menu
    expect(sidebarMarkup).toContain('data-testid="conversation-hover-actions"');
    expect(sidebarMarkup).toContain("group-hover/conv:hidden");
    expect(sidebarMarkup).toContain("hidden group-hover/conv:flex");
    expect(sidebarMarkup).toContain('aria-label="更多会话操作"');
    expect(sidebarMarkup).not.toContain('aria-label="归档会话"');
    expect(sidebarMarkup).not.toContain('aria-label="取消置顶"');
    expect(sidebarMarkup).not.toContain('aria-label="置顶会话"');
    expect(sidebarMarkup).not.toContain('aria-label="复制 Conversation ID"');
    expect(sidebarMarkup).toContain("已归档 (1)");
  });

  it("renders irreversible DeleteConversationConfirmDialog only when conversation is targeted", () => {
    const emptyMarkup = renderToStaticMarkup(
      <DeleteConversationConfirmDialog
        conversation={null}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(emptyMarkup).toBe("");

    const openMarkup = renderToStaticMarkup(
      <DeleteConversationConfirmDialog
        conversation={{
          id: "conv_del_1",
          agyConversationId: null,
          title: "NVDA Put Spread 复盘",
          createdAt: "2026-11-12T10:00:00.000Z",
          updatedAt: "2026-11-13T10:00:00.000Z",
          messageCount: 4,
          toolCallCount: 1,
          lastMessage: "上一条消息",
        }}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(openMarkup).toContain("确认删除会话");
    expect(openMarkup).toContain("NVDA Put Spread 复盘");
    expect(openMarkup).toContain("不可恢复");
    expect(openMarkup).toContain("归档会话");
    expect(openMarkup).toContain("确认删除");
  });

  it("validates sendability and mutates composer quote sections purely via helpers", () => {
    const emptyQuoteOnly: QuoteSection[] = [
      { id: "s1", quote: { role: "assistant", text: "AI 的这段话" }, comment: "   " },
    ];
    expect(hasSendableQuoteSections(emptyQuoteOnly)).toBe(false);

    const commentedQuote: QuoteSection[] = [
      { id: "s1", quote: { role: "assistant", text: "AI 的这段话" }, comment: "怎么看" },
    ];
    expect(hasSendableQuoteSections(commentedQuote)).toBe(true);

    const multiWithBlankComment: QuoteSection[] = [
      { id: "s1", quote: { role: "assistant", text: "第一段" }, comment: "" },
      { id: "s2", quote: { role: "assistant", text: "第二段" }, comment: "展开说说" },
    ];
    expect(hasSendableQuoteSections(multiWithBlankComment)).toBe(true);

    let seq = 1;
    const attachedInPlace = applyQuoteToSections(
      [{ id: "s1", quote: null, comment: "   " }],
      "s1",
      { role: "assistant", text: "引用片段" },
      () => `sec_${++seq}`,
    );
    expect(attachedInPlace.targetId).toBe("s1");
    expect(attachedInPlace.nextSections[0]?.quote?.text).toBe("引用片段");

    const appended = applyQuoteToSections(
      attachedInPlace.nextSections,
      "s1",
      { role: "assistant", text: "第二条引用" },
      () => `sec_${++seq}`,
    );
    expect(appended.targetId).toBe("sec_2");
    expect(appended.nextSections).toHaveLength(2);

    const removed = removeQuoteFromSections(appended.nextSections, "sec_2");
    expect(removed.nextSections).toHaveLength(1);
    expect(removed.focusTargetId).toBe("s1");
  });

  it("classifies Moomoo CLI vs IBKR MCP tool calls in timeline cards and inspection summaries", () => {
    expect(
      classifyToolCall({
        skillId: "run_command",
        actionId: "run_command",
        args: {
          CommandLine: "/Users/tester/.moomoo/bin/moomoo option chain US.NVDA --format json",
        },
      }),
    ).toEqual({
      provider: "moomoo_cli",
      displaySkillId: "moomoo-cli",
      displayActionId: "option chain",
    });

    expect(
      formatToolDisplayName("run_command", "run_command", {
        CommandLine: "moomoo snapshot US.AAPL --format json",
      }),
    ).toBe("moomoo-cli · snapshot");

    const moomooCardHtml = renderToStaticMarkup(
      <ToolCallCard
        callId="m1"
        skillId="run_command"
        actionId="run_command"
        args={{ CommandLine: "moomoo option-underlying-overview --codes US.AAPL --format json" }}
        createdAt="2026-11-14T10:00:00.000Z"
        result={{ callId: "m1", status: "success", result: "{}", elapsedMs: 210 }}
      />,
    );
    expect(moomooCardHtml).toContain("moomoo-cli · option-underlying-overview");
    expect(moomooCardHtml).toContain("210ms");

    const headerHtml = renderToStaticMarkup(
      <MemoryRouter>
        <AgentHeader
          agentStatus={null}
          hasElectron={true}
          sidebarOpen={true}
          defaultAdvancedOpen={true}
          canInspectTools={true}
          onToggleSidebar={() => {}}
          onRefreshStatus={() => {}}
          onOpenToolInspect={() => {}}
        />
      </MemoryRouter>,
    );
    expect(headerHtml).toContain("工具耗时");

    const inspection: ConversationInspection = {
      conversationId: "conv_1",
      agyConversationId: null,
      title: "NVDA Option Research",
      createdAt: "2026-11-14T10:00:00.000Z",
      updatedAt: "2026-11-14T10:01:00.000Z",
      pinned: false,
      archived: false,
      messageCount: 2,
      skillsUsed: ["moomoo-cli", "ibkr_readonly"],
      toolCalls: [
        {
          callId: "c1",
          runId: "r1",
          skillId: "run_command",
          actionId: "run_command",
          args: { CommandLine: "moomoo snapshot US.NVDA --format json" },
          status: "success",
          elapsedMs: 220,
          resultPreview: "{}",
          createdAt: "2026-11-14T10:00:01.000Z",
          completedAt: "2026-11-14T10:00:01.220Z",
        },
        {
          callId: "c2",
          runId: "r1",
          skillId: "ibkr_readonly",
          actionId: "get_market_data",
          args: { symbol: "NVDA" },
          status: "success",
          elapsedMs: 1800,
          resultPreview: "{}",
          createdAt: "2026-11-14T10:00:02.000Z",
          completedAt: "2026-11-14T10:00:03.800Z",
        },
      ],
      toolSummary: [
        {
          skillId: "ibkr_readonly",
          actionId: "get_market_data",
          provider: "ibkr_mcp",
          count: 1,
          errorCount: 0,
          totalElapsedMs: 1800,
        },
        {
          skillId: "moomoo-cli",
          actionId: "snapshot",
          provider: "moomoo_cli",
          count: 1,
          errorCount: 0,
          totalElapsedMs: 220,
        },
      ],
      auditRuns: [],
    };

    const providers = deriveProviderSummary(inspection);
    expect(providers[0]).toMatchObject({ provider: "ibkr_mcp", count: 1, totalElapsedMs: 1800 });
    expect(providers[1]).toMatchObject({ provider: "moomoo_cli", count: 1, totalElapsedMs: 220 });

    const md = buildToolInspectionMarkdown(inspection);
    expect(md).toContain("IBKR MCP");
    expect(md).toContain("Moomoo CLI");
    expect(md).toContain("moomoo-cli · snapshot");

    expect(formatInspectCallDurationLabel("pending", null)).toBe("进行中");
    expect(formatInspectCallDurationLabel("ended", null)).toBe("未返回");
    expect(formatInspectCallDurationLabel("cancelled", null)).toBe("已取消");
    expect(formatInspectCallDurationLabel("error", null)).toBe("已中断");
    expect(formatInspectCallDurationLabel("success", 1800)).toBe("1.8s");
  });

  it("validates Moomoo IPC payloads and preserves login failure error across post-login refresh", async () => {
    expect(
      isMoomooCliStatus({
        installed: true,
        path: "/Users/tester/.moomoo/bin/moomoo",
        version: "0.6.0",
        loggedIn: true,
        expired: false,
        status: "logged_in",
        quoteEnabled: true,
        tradeEnabled: false,
        quotePermissions: ["quote:read"],
        clientName: null,
        expiresAt: null,
        apiReachable: true,
        apiLatencyMs: 42,
        updateAvailable: false,
        latestVersion: null,
        error: null,
        checkedAt: "2026-11-23T13:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      isMoomooCliStatus({
        installed: true,
        status: "invalid_enum",
      }),
    ).toBe(false);
    expect(
      isCliUpdateResult({
        ok: true,
        updated: true,
        upToDate: false,
        previousVersion: "0.5.0",
        currentVersion: "0.6.0",
        message: "updated",
      }),
    ).toBe(true);
    expect(isCliUpdateResult({ ok: true })).toBe(false);
    expect(parseMoomooLoginResult({ ok: false, message: "登录超时" })).toEqual({
      ok: false,
      message: "登录超时",
    });

    let currentError: string | null = null;
    let loggingIn = false;
    const refreshOptions: Array<{ preserveError?: boolean } | undefined> = [];

    await executeMoomooLoginAction({
      loginFn: async () => ({ ok: false, message: "Moomoo 浏览器登录超时 (180s)" }),
      refreshStatus: async (_checkConnectivity, options) => {
        refreshOptions.push(options);
        if (!options?.preserveError) {
          currentError = null;
        }
        return null;
      },
      isMounted: () => true,
      setLoggingIn: (next) => {
        loggingIn = next;
      },
      setError: (err) => {
        currentError = err;
      },
    });

    expect(loggingIn).toBe(false);
    expect(refreshOptions).toEqual([{ preserveError: true }]);
    expect(currentError).toBe("Moomoo 浏览器登录超时 (180s)");

    // Successful login clears error and triggers normal refresh
    await executeMoomooLoginAction({
      loginFn: async () => ({ ok: true, message: "ok" }),
      refreshStatus: async (_checkConnectivity, options) => {
        refreshOptions.push(options);
        if (!options?.preserveError) {
          currentError = null;
        }
        return null;
      },
      isMounted: () => true,
      setLoggingIn: (next) => {
        loggingIn = next;
      },
      setError: (err) => {
        currentError = err;
      },
    });

    expect(refreshOptions[1]).toEqual({ preserveError: false });
    expect(currentError).toBeNull();
  });

  it("aligns UserMessage right edge to the centered reading column width", () => {
    const html = renderToStaticMarkup(
      <UserMessage content="测试对齐" createdAt="2026-11-23T15:00:00.000Z" />,
    );
    expect(html).toContain("mx-auto w-full max-w-4xl flex justify-end");
  });

  it("shows live elapsed time while tools run and settles unreturned calls once the turn completes", () => {
    const items = eventsToUIItems([
      {
        type: "tool_call",
        callId: "c1",
        skillId: "call_mcp_tool",
        actionId: "get_price_snapshot",
        args: { symbol: "TSM" },
        createdAt: "2026-11-23T15:00:00.000Z",
      },
      // Duplicate ACTIVE update with same callId should not create a second item
      {
        type: "tool_call",
        callId: "c1",
        skillId: "call_mcp_tool",
        actionId: "get_price_snapshot",
        args: { symbol: "TSM", detailed: true },
        createdAt: "2026-11-23T15:00:00.200Z",
      },
      {
        type: "tool_result",
        callId: "c1",
        status: "success",
        result: "ok",
        elapsedMs: 1500,
        completedAt: "2026-11-23T15:00:01.500Z",
      },
      {
        type: "tool_call",
        callId: "c2",
        skillId: "call_mcp_tool",
        actionId: "get_price_snapshot",
        args: { symbol: "NVDA" },
        createdAt: "2026-11-23T15:00:02.000Z",
      },
    ]);

    const toolItems = items.filter(
      (i): i is Extract<typeof i, { kind: "tool_card" }> => i.kind === "tool_card",
    );
    expect(toolItems).toHaveLength(2);

    const runningHtml = renderToStaticMarkup(
      <ToolCallGroup items={toolItems} isTurnRunning={true} />,
    );
    expect(runningHtml).toContain("正在调用工具 (1/2)");
    expect(runningHtml).toContain("已耗时 1.5s");

    const finishedHtml = renderToStaticMarkup(
      <ToolCallGroup
        items={toolItems}
        boundaryAt="2026-11-23T15:00:05.000Z"
        isTurnRunning={false}
      />,
    );
    expect(finishedHtml).toContain("已调用 2 次工具");
    expect(finishedHtml).toContain("1.5s");
    expect(finishedHtml).toContain("1 未返回");
    expect(finishedHtml).not.toContain("正在调用工具");
  });

  it("extracts clean turn previews and renders TurnNavigator dot rail for multi-turn chats", () => {
    const entries = groupTimelineItems([
      {
        kind: "message",
        role: "user",
        content: "> 引用的上文\n\n分析一下 TSM 期权",
        createdAt: "2026-11-23T11:01:00.000Z",
      },
      {
        kind: "message",
        role: "assistant",
        content: '### 结论\n\n```option-card\n{"symbol":"TSM"}\n```\n\n建议看跌信用价差。',
        createdAt: "2026-11-23T11:01:15.000Z",
      },
      {
        kind: "message",
        role: "user",
        content: "NVDA 呢？",
        createdAt: "2026-11-23T11:05:00.000Z",
      },
      {
        kind: "message",
        role: "assistant",
        content: "**NVDA** 建议关注长期看涨价差。",
        createdAt: "2026-11-23T11:05:10.000Z",
      },
    ]);

    const turns = extractTimelineTurns(entries);
    expect(turns).toHaveLength(2);
    expect(turns[0].userText).toBe("分析一下 TSM 期权");
    expect(turns[0].assistantPreview).toContain("[期权策略卡片]");
    expect(turns[0].assistantPreview).toContain("建议看跌信用价差。");
    expect(turns[1].userText).toBe("NVDA 呢？");
    expect(turns[1].assistantPreview).toBe("NVDA 建议关注长期看涨价差。");
    expect(formatTurnPreviewText("**bold** [link](https://example.com)")).toBe("bold link");

    const singleTurnHtml = renderToStaticMarkup(
      <TurnNavigator turns={[turns[0]]} activeTurnIndex={0} onSelectTurn={() => {}} />,
    );
    expect(singleTurnHtml).toBe("");

    const navHtml = renderToStaticMarkup(
      <TurnNavigator turns={turns} activeTurnIndex={1} onSelectTurn={() => {}} />,
    );
    expect(navHtml).toContain('data-testid="turn-navigator"');
    expect(navHtml).toContain('aria-label="跳转到第 1 轮对话：分析一下 TSM 期权"');
    expect(navHtml).toContain('aria-current="step"');
  });

  it("merges updated args on duplicate callId tool_call events during live streaming", () => {
    let items: UIItem[] = [];
    items = applyAgentEventToUIItems(items, {
      type: "tool_call",
      callId: "live_c1",
      skillId: "call_mcp_tool",
      actionId: "get_market_data",
      args: {},
      createdAt: "2026-11-24T00:00:00.000Z",
    });
    items = applyAgentEventToUIItems(items, {
      type: "tool_call",
      callId: "live_c1",
      skillId: "call_mcp_tool",
      actionId: "get_market_data",
      args: { symbol: "NVDA" },
      createdAt: "2026-11-24T00:00:00.100Z",
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.kind).toBe("tool_card");
    if (items[0]?.kind === "tool_card") {
      expect(items[0].args).toEqual({ symbol: "NVDA" });
    }
  });

  it("renders Agent projects sidebar grouping, System Prompt header, and ProjectEditorModal", () => {
    const now = new Date().toISOString();
    const projects: AgentProject[] = [
      {
        id: "proj_us_discretionary",
        name: "美股主观实盘",
        icon: "📈",
        prompt: "# 美股主观实盘",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "proj_short_term",
        name: "短期期权机会",
        icon: "⚡",
        prompt: "专注 7-21 DTE 短期机会",
        createdAt: now,
        updatedAt: now,
      },
    ];

    const headerMarkup = renderToStaticMarkup(
      <MemoryRouter>
        <AgentHeader
          agentStatus={null}
          hasElectron={true}
          sidebarOpen={true}
          defaultAdvancedOpen={true}
          activeProject={projects[1]}
          hasSystemPrompt={true}
          onToggleSidebar={() => {}}
          onRefreshStatus={() => {}}
          onOpenSystemPrompt={() => {}}
          onEditActiveProject={() => {}}
        />
      </MemoryRouter>,
    );
    expect(headerMarkup).toContain("系统提示词");
    expect(headerMarkup).toContain("短期期权机会");
    expect(DEFAULT_SYSTEM_PROMPT_TEXT).toContain("Moomoo CLI");
    expect(DEFAULT_SYSTEM_PROMPT_TEXT).toContain("IBKR MCP");

    const sampleConversations: ConversationSummary[] = [
      ...Array.from({ length: 6 }, (_, idx) => ({
        id: `conv_p1_${idx + 1}`,
        title: `实盘对话 ${idx + 1}`,
        createdAt: now,
        updatedAt: now,
        agyConversationId: null,
        projectId: "proj_us_discretionary",
        messageCount: 1,
        lastMessage: "msg",
        pinned: false,
        archived: false,
      })),
      {
        id: "conv_free_1",
        title: "自由问答",
        createdAt: now,
        updatedAt: now,
        agyConversationId: null,
        projectId: null,
        messageCount: 1,
        lastMessage: "free",
        pinned: false,
        archived: false,
      },
    ];

    const groupedSidebarMarkup = renderToStaticMarkup(
      <SessionSidebar
        conversations={sampleConversations}
        projects={projects}
        activeConversationId="conv_p1_1"
        activeProjectId="proj_us_discretionary"
        onNewChat={() => {}}
        onNewChatInProject={() => {}}
        onCreateProject={() => {}}
        onEditProject={() => {}}
        onSelectConversation={() => {}}
        onRenameConversation={() => {}}
        onTogglePin={() => {}}
        onToggleArchive={() => {}}
        onMoveConversationToProject={() => {}}
        onDeleteConversation={() => {}}
      />,
    );
    expect(groupedSidebarMarkup).toContain("美股主观实盘");
    expect(groupedSidebarMarkup).toContain("短期期权机会");
    expect(groupedSidebarMarkup).toContain("展开显示（其余 1 条）");
    expect(groupedSidebarMarkup).toContain("自由对话（仅系统提示词）");
    expect(groupedSidebarMarkup).toContain("自由问答");

    const modalMarkup = renderToStaticMarkup(
      <ProjectEditorModal
        isOpen={true}
        mode="edit"
        project={projects[1]}
        conversationCount={3}
        starredSymbols={["NVDA", "TSLA"]}
        hasElectron={true}
        onClose={() => {}}
        onSave={async () => {}}
        onDelete={async () => {}}
      />,
    );
    expect(modalMarkup).toContain("编辑项目 · 短期期权机会");
    expect(modalMarkup).toContain("专注 7-21 DTE 短期机会");
    expect(modalMarkup).toContain("删除项目");
    expect(modalMarkup).toContain("星标 (2): NVDA, TSLA");

    expect(estimateConversationMenuHeight(0)).toBe(268);
    expect(estimateConversationMenuHeight(3)).toBeGreaterThan(400);
    expect(estimateConversationMenuHeight(20)).toBe(estimateConversationMenuHeight(5));

    const createModalMarkup = renderToStaticMarkup(
      <ProjectEditorModal
        isOpen={true}
        mode="create"
        starredSymbols={["NVDA"]}
        hasElectron={true}
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    expect(createModalMarkup).toContain("短期期权战术（1–2周）模板");
  });

  it("extracts update_steps and update_focus into StepProgressCard without polluting ToolCallGroup", () => {
    expect(
      parseStepChecklistArgs({
        steps: [
          { title: "获取 IBKR 持仓", status: "done" },
          { title: "扫描期权链", status: "in_progress" },
          { title: "生成策略卡片", status: "pending" },
        ],
      }),
    ).toEqual([
      { title: "获取 IBKR 持仓", status: "done" },
      { title: "扫描期权链", status: "in_progress" },
      { title: "生成策略卡片", status: "pending" },
    ]);
    expect(parseFocusArgs({ focus: "正在拉取 TSM 期权链" })).toBe("正在拉取 TSM 期权链");

    const grouped = groupTimelineItems([
      {
        kind: "tool_card",
        callId: "s1",
        skillId: "update_steps",
        actionId: "update_steps",
        args: {
          steps: [
            { title: "获取 IBKR 持仓", status: "done" },
            { title: "扫描期权链", status: "in_progress" },
          ],
        },
        createdAt: "2026-11-24T13:00:00.000Z",
      },
      {
        kind: "tool_card",
        callId: "f1",
        skillId: "update_focus",
        actionId: "update_focus",
        args: { focus: "正在拉取 TSM 期权链" },
        createdAt: "2026-11-24T13:00:01.000Z",
      },
      {
        kind: "tool_card",
        callId: "t1",
        skillId: "call_mcp_tool",
        actionId: "get_price_snapshot",
        args: { symbol: "TSM" },
        createdAt: "2026-11-24T13:00:02.000Z",
        result: {
          callId: "t1",
          status: "success",
          result: "ok",
          elapsedMs: 420,
        },
      },
    ]);

    expect(grouped.map((g) => g.kind)).toEqual(["step_progress", "tool_group"]);
    if (grouped[0].kind === "step_progress") {
      const runningProgressHtml = renderToStaticMarkup(
        <StepProgressCard steps={grouped[0].steps} focus={grouped[0].focus} isTurnRunning={true} />,
      );
      expect(runningProgressHtml).toContain("任务进度 (1/2)");
      expect(runningProgressHtml).toContain("获取 IBKR 持仓");
      expect(runningProgressHtml).toContain("扫描期权链");
      expect(runningProgressHtml).toContain("正在拉取 TSM 期权链");
    }
    if (grouped[1].kind === "tool_group") {
      expect(grouped[1].items).toHaveLength(1);
    }

    const doneProgressHtml = renderToStaticMarkup(
      <StepProgressCard
        steps={[
          { title: "获取 IBKR 持仓", status: "done" },
          { title: "扫描期权链", status: "done" },
        ]}
        isTurnRunning={false}
      />,
    );
    expect(doneProgressHtml).toContain("任务进度 (2/2)");
    expect(doneProgressHtml).toContain('aria-expanded="false"');
  });

  it("renders calm EmptyState aligned with Agent Alpha and dynamic CLI without stale copy or emojis", () => {
    const codexEmptyHtml = renderToStaticMarkup(<EmptyState cli="codex" hasProjects={true} />);
    expect(codexEmptyHtml).toContain("Agent Alpha 研究工作台");
    expect(codexEmptyHtml).toContain("由本地 Codex CLI 驱动");
    expect(codexEmptyHtml).toContain("omdo SEC");
    expect(codexEmptyHtml).toContain("IBKR MCP");
    expect(codexEmptyHtml).not.toContain("IB Gateway");
    expect(codexEmptyHtml).not.toContain("🤖");
    expect(codexEmptyHtml).not.toContain("🌐");
  });

  it("renders flat hairline TickerGraphDrawer without template leakage and deduplicates starred symbols", () => {
    const drawerHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TickerGraphDrawer
          starred={["NVDA"]}
          thesisCount={3}
          availableGraphSymbols={["NVDA", "MSFT"]}
          newTicker=""
          starredError={null}
          onNewTickerChange={() => {}}
          onToggleStarred={() => {}}
        />
      </MemoryRouter>,
    );
    expect(drawerHtml).toContain("Ticker Graph");
    expect(drawerHtml).toContain("已存档 3 · 星标 1");
    expect(drawerHtml).toContain("NVDA");
    expect(drawerHtml).toContain("· 已有图谱");
    expect(drawerHtml).toContain("本地已存档图谱");
    expect(drawerHtml).toContain("MSFT");
    expect(drawerHtml.split("本地已存档图谱")[1]).not.toContain("NVDA");
    expect(drawerHtml).not.toContain("{{starred}}");
  });
});
