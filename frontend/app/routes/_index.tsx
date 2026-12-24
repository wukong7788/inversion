import type { Route } from "./+types/_index";
import { useCallback, useState } from "react";
import { AgentHeader } from "~/components/agent/agent-header";
import { AuditReplayModal } from "~/components/agent/audit-replay-modal";
import { ComposerPanel } from "~/components/agent/composer-panel";
import { ErrorBanner } from "~/components/agent/error-banner";
import { MessageTimeline } from "~/components/agent/message-timeline";
import { ProjectEditorModal } from "~/components/agent/project-editor-modal";
import { ProjectPromptModal } from "~/components/agent/project-prompt-modal";
import { SelectionQuotePopover } from "~/components/agent/selection-quote-popover";
import { SessionSidebar } from "~/components/agent/session-sidebar";
import { TickerGraphDrawer } from "~/components/agent/ticker-graph-drawer";
import { ToolInspectModal } from "~/components/agent/tool-inspect-modal";
import { Sidebar } from "~/components/sidebar";
import { useAgentComposer } from "~/hooks/use-agent-composer";
import { useAgentCli } from "~/hooks/use-agent-cli";
import { useAgentConversations } from "~/hooks/use-agent-conversations";
import { useAgentRuntime } from "~/hooks/use-agent-runtime";
import { useAgentSelectionQuote } from "~/hooks/use-agent-selection-quote";
import type { OptionsStrategyData } from "~/types/agent";
import { loadStarred } from "~/utils/starred.server";
import { getReportsOverview } from "~/utils/reports.server";

export const meta: Route.MetaFunction = () => [
  { title: "Inversion - Agent Alpha" },
  {
    name: "description",
    content:
      "Agent Alpha equity research workbench powered by First-Principles x Inversion Red-Team",
  },
];

export const loader = async () => {
  const [starredSymbols, overview] = await Promise.all([
    Promise.resolve(loadStarred()),
    getReportsOverview().catch(() => ({
      analyst: [],
      thesis: [],
      earnings: [],
      availableSymbols: [],
      excludedEarningsReports: 0,
    })),
  ]);
  return {
    starredSymbols,
    thesisCount: overview.thesis.length,
    availableGraphSymbols: overview.availableSymbols,
  };
};

interface AuditTargetState {
  data: OptionsStrategyData;
  elapsedMs?: number;
  rawResult?: unknown;
  userPrompt?: string;
  thinking?: string | null;
}

export default function AgentAlphaPage({ loaderData }: Route.ComponentProps) {
  const { starredSymbols: initialStarred, thesisCount, availableGraphSymbols } = loaderData;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [graphDrawerOpen, setGraphDrawerOpen] = useState(false);
  const [starred, setStarred] = useState<string[]>(initialStarred);
  const [starredError, setStarredError] = useState<string | null>(null);
  const [newTicker, setNewTicker] = useState("");
  const [auditTarget, setAuditTarget] = useState<AuditTargetState | null>(null);
  const [isToolInspectOpen, setIsToolInspectOpen] = useState(false);
  const [projectEditorState, setProjectEditorState] = useState<{
    mode: "create" | "edit";
    project?: AgentProject | null;
  } | null>(null);

  const runtime = useAgentRuntime();
  const cliState = useAgentCli(runtime.hasElectron);
  const codex = cliState.cli === "codex" ? cliState : undefined;
  const selection = useAgentSelectionQuote();
  const composer = useAgentComposer({
    hasElectron: runtime.hasElectron,
    onClearSelectionQuote: selection.clearSelectionQuote,
  });

  const handleBeforeSubmit = useCallback(() => {
    composer.setIsSlashOpen(false);
  }, [composer.setIsSlashOpen]);

  const handleResetComposer = useCallback(() => {
    composer.resetComposer();
    selection.clearSelectionQuote();
  }, [composer.resetComposer, selection.clearSelectionQuote]);

  const convState = useAgentConversations({
    hasElectron: runtime.hasElectron,
    cli: cliState.cli,
    canSend: !runtime.checkingUpdate && (!codex || (codex.ready && !codex.effortUnsupported)),
    effort: codex ? codex.effort : runtime.effort,
    modelId: codex ? codex.model?.id : runtime.agyModelId,
    ibkrMcpEnabled: runtime.ibkrMcpEnabled,
    enabledConnectors: runtime.enabledConnectors,
    onBeforeSubmit: handleBeforeSubmit,
    onResetComposer: handleResetComposer,
  });

  const handleOpenAudit = useCallback(
    (data: OptionsStrategyData, elapsedMs?: number, rawResult?: unknown) => {
      setAuditTarget({
        data,
        elapsedMs,
        rawResult,
        userPrompt: composer.getAuditUserPrompt(),
      });
    },
    [composer.getAuditUserPrompt],
  );

  const handleToggleStarred = async (symbol: string) => {
    const clean = symbol.trim().toUpperCase();
    if (!clean) return;
    setStarredError(null);
    try {
      const formData = new FormData();
      formData.set("symbol", clean);
      const res = await fetch("/api/starred", {
        method: "POST",
        body: formData,
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const errMsg =
          data && typeof data === "object" && "error" in data && typeof data.error === "string"
            ? data.error
            : `自选更新失败 (${res.status})`;
        setStarredError(errMsg);
        return;
      }
      if (
        data &&
        typeof data === "object" &&
        "starred" in data &&
        Array.isArray(data.starred) &&
        data.starred.every((item): item is string => typeof item === "string")
      ) {
        setStarred(data.starred);
        setNewTicker("");
      } else {
        setStarredError("自选接口返回格式无效");
      }
    } catch (err) {
      setStarredError(err instanceof Error ? err.message : "自选更新失败");
    }
  };

  return (
    <div className="app-shell flex h-screen overflow-hidden">
      <Sidebar />

      <main className="app-main flex flex-1 flex-col overflow-hidden">
        <AgentHeader
          agentStatus={runtime.agentStatus}
          hasElectron={runtime.hasElectron}
          cli={cliState.cli}
          codexStatus={cliState.status}
          codexLoading={cliState.loading}
          isRunning={convState.isRunning}
          onSelectCli={(next) => {
            runtime.setIsConnectorMenuOpen(false);
            cliState.selectCli(next);
          }}
          sidebarOpen={sidebarOpen}
          graphDrawerOpen={graphDrawerOpen}
          checkingUpdate={runtime.checkingUpdate}
          updateResult={runtime.updateResults[cliState.cli]}
          activeProject={convState.activeProject}
          hasSystemPrompt={Boolean(runtime.systemPromptState.prompt.trim())}
          canInspectTools={Boolean(runtime.hasElectron && convState.conversationId)}
          onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
          onToggleGraphDrawer={() => setGraphDrawerOpen((prev) => !prev)}
          onRefreshStatus={() => {
            if (codex) void codex.refresh(true);
            else void runtime.refreshStatus();
          }}
          onCheckUpdate={() => {
            void runtime.handleCheckCliUpdate(
              cliState.cli,
              (codex ? codex.status?.version : runtime.agentStatus?.agyVersion) ?? null,
              codex ? () => codex.refresh(true) : runtime.refreshStatus,
            );
          }}
          onOpenSystemPrompt={runtime.openSystemPrompt}
          onEditActiveProject={(project) => setProjectEditorState({ mode: "edit", project })}
          onOpenToolInspect={() => setIsToolInspectOpen(true)}
        />

        <div className="flex flex-1 overflow-hidden">
          {sidebarOpen && (
            <SessionSidebar
              conversations={convState.conversations}
              projects={convState.projects}
              activeConversationId={convState.conversationId}
              activeProjectId={convState.activeProjectId}
              onNewChat={() => {
                void convState.handleNewChat();
              }}
              onNewChatInProject={(projectId) => {
                void convState.handleNewChat(projectId);
              }}
              onCreateProject={() => setProjectEditorState({ mode: "create", project: null })}
              onEditProject={(project) => setProjectEditorState({ mode: "edit", project })}
              onSelectConversation={(id) => {
                void convState.selectConversation(id);
              }}
              onRenameConversation={convState.handleRenameConversation}
              onTogglePin={convState.handleTogglePin}
              onToggleArchive={convState.handleToggleArchive}
              onMoveConversationToProject={convState.handleMoveConversationToProject}
              onDeleteConversation={convState.handleDeleteConversation}
            />
          )}

          <div
            ref={selection.chatPaneRef}
            className="flex-1 flex flex-col overflow-hidden relative"
          >
            <SelectionQuotePopover
              selectionQuote={selection.selectionQuote}
              onApplyQuote={composer.handleApplyQuote}
            />

            {convState.error && (
              <div className="px-8 pt-3">
                <ErrorBanner message={convState.error} onDismiss={() => convState.setError(null)} />
              </div>
            )}

            <MessageTimeline
              items={convState.items}
              isRunning={convState.isRunning}
              hasElectron={runtime.hasElectron}
              cli={cliState.cli}
              activeProject={convState.activeProject}
              hasProjects={convState.projects.length > 0}
              scrollRef={selection.scrollRef}
              onStartSelection={selection.startMessageSelection}
              onSelectHint={composer.setSingleInputText}
              onEditProject={(project) => setProjectEditorState({ mode: "edit", project })}
              onOpenSystemPrompt={runtime.openSystemPrompt}
              onResendMessage={(editedText) => convState.submitMessage(editedText, false)}
              onOpenAudit={handleOpenAudit}
            />

            <ComposerPanel
              hasElectron={runtime.hasElectron}
              isRunning={convState.isRunning}
              agentStatus={runtime.agentStatus}
              codex={codex}
              composerSections={composer.composerSections}
              activeSection={composer.activeSection}
              activeSectionId={composer.activeSectionId}
              activeComment={composer.activeComment}
              hasSendableContent={composer.hasSendableContent && !runtime.checkingUpdate}
              sectionTextareaRefs={composer.sectionTextareaRefs}
              inputRef={composer.inputRef}
              composerImeRef={composer.composerImeRef}
              onFocusSection={composer.setActiveSectionId}
              onSectionInputChange={composer.handleSectionInputChange}
              onSectionKeyDown={(e, section, index) =>
                composer.handleSectionKeyDown(e, section, index, convState.submitMessage)
              }
              onRemoveSectionQuote={composer.handleRemoveSectionQuote}
              onSend={() => composer.sendWith(convState.submitMessage)}
              onStopRun={() => {
                void convState.handleStopRun();
              }}
              isSlashOpen={composer.isSlashOpen}
              onSetSlashOpen={composer.setIsSlashOpen}
              onClearSlashQuery={() => composer.setSlashQuery("")}
              filteredSkills={composer.filteredSkills}
              slashIndex={composer.slashIndex}
              onSelectSkill={composer.selectSkill}
              onRefreshSkills={() => {
                void composer.refreshSkills();
              }}
              ibkrMcpEnabled={runtime.ibkrMcpEnabled}
              enabledConnectors={runtime.enabledConnectors}
              connectorsState={runtime.connectorsState}
              isConnectorMenuOpen={runtime.isConnectorMenuOpen}
              onSetConnectorMenuOpen={runtime.setIsConnectorMenuOpen}
              connectorSaving={runtime.connectorSaving}
              connectorAuthorizing={runtime.connectorAuthorizing}
              connectorAuthorizingId={runtime.connectorAuthorizingId}
              authorizingByConnector={runtime.authorizingByConnector}
              connectorError={runtime.connectorError}
              ibkrMcpTools={runtime.ibkrMcpTools}
              ibkrMcpToolsLoading={runtime.ibkrMcpToolsLoading}
              connectorTools={runtime.connectorTools}
              connectorToolsLoading={runtime.connectorToolsLoading}
              moomooStatus={runtime.moomooStatus}
              moomooChecking={runtime.moomooChecking}
              moomooUpdating={runtime.moomooUpdating}
              moomooLoggingIn={runtime.moomooLoggingIn}
              moomooError={runtime.moomooError}
              moomooUpdateResult={runtime.moomooUpdateResult}
              onRefreshMoomooStatus={() => {
                void runtime.refreshMoomooStatus(true);
              }}
              onUpdateMoomooCli={() => {
                void runtime.handleUpdateMoomooCli();
              }}
              onLoginMoomooCli={() => {
                void runtime.handleLoginMoomooCli();
              }}
              onRefreshConnectors={() => {
                void runtime.refreshConnectors();
              }}
              onRefreshIbkrMcpTools={() => {
                void runtime.refreshIbkrMcpTools(true);
              }}
              onRefreshConnectorTools={(id) => {
                void runtime.refreshConnectorTools(id, true);
              }}
              onToggleIbkrConnector={(next) => {
                void runtime.handleToggleIbkrConnector(next);
              }}
              onAuthorizeIbkrConnector={() => {
                void runtime.handleAuthorizeIbkrConnector();
              }}
              onToggleConnector={(id, next) => {
                void runtime.handleToggleConnector(id, next);
              }}
              onAuthorizeConnector={(id) => {
                void runtime.handleAuthorizeConnector(id);
              }}
              effort={runtime.effort}
              onSelectEffort={runtime.handleSelectEffort}
              agyModelId={runtime.agyModelId}
              onSelectAgyModel={runtime.handleSelectAgyModel}
            />
          </div>

          {graphDrawerOpen && (
            <TickerGraphDrawer
              starred={starred}
              thesisCount={thesisCount}
              availableGraphSymbols={availableGraphSymbols}
              newTicker={newTicker}
              starredError={starredError}
              onNewTickerChange={setNewTicker}
              onToggleStarred={handleToggleStarred}
            />
          )}
        </div>

        {auditTarget && (
          <AuditReplayModal
            isOpen={Boolean(auditTarget)}
            onClose={() => setAuditTarget(null)}
            data={auditTarget.data}
            elapsedMs={auditTarget.elapsedMs}
            rawResult={auditTarget.rawResult}
            userPrompt={auditTarget.userPrompt}
            thinking={auditTarget.thinking}
          />
        )}

        <ProjectPromptModal
          isOpen={runtime.isSystemPromptOpen}
          title="系统提示词"
          subtitle="对所有项目与自由对话全局生效；omdo / 第一性原理纪律与可选连接器边界在此配置。"
          placeholder="输入全局生效的系统级提示词..."
          initialPrompt={runtime.systemPromptState.prompt}
          defaultPrompt={runtime.systemPromptState.defaultPrompt}
          maxLength={runtime.systemPromptState.maxLength}
          updatedAt={runtime.systemPromptState.updatedAt}
          starredSymbols={runtime.systemPromptState.starredSymbols}
          hasElectron={runtime.hasElectron}
          onClose={() => runtime.setIsSystemPromptOpen(false)}
          onSave={runtime.handleSaveSystemPrompt}
        />

        <ProjectEditorModal
          isOpen={Boolean(projectEditorState)}
          mode={projectEditorState?.mode ?? "create"}
          project={projectEditorState?.project ?? null}
          conversationCount={
            projectEditorState?.project
              ? convState.conversations.filter(
                  (conv) => conv.projectId === projectEditorState.project!.id,
                ).length
              : 0
          }
          starredSymbols={runtime.systemPromptState.starredSymbols}
          hasElectron={runtime.hasElectron}
          onClose={() => setProjectEditorState(null)}
          onSave={async (payload) => {
            if (projectEditorState?.mode === "edit" && projectEditorState.project) {
              await convState.handleUpdateProject(projectEditorState.project.id, payload);
            } else {
              await convState.handleCreateProject(payload);
            }
          }}
          onDelete={async (projectId) => {
            await convState.handleDeleteProject(projectId);
          }}
        />

        <ToolInspectModal
          isOpen={isToolInspectOpen}
          conversationId={convState.conversationId}
          conversationTitle={
            convState.conversations.find((c) => c.id === convState.conversationId)?.title
          }
          hasElectron={runtime.hasElectron}
          onClose={() => setIsToolInspectOpen(false)}
        />
      </main>
    </div>
  );
}
