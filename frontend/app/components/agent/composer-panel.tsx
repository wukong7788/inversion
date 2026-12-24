import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { ComposerQuotePill } from "~/components/agent/composer-quote-pill";
import { ConnectorMenuPopover } from "~/components/agent/connector-menu-popover";
import { EffortMenuPopover } from "~/components/agent/effort-menu-popover";
import { SkillMenuPopover } from "~/components/agent/skill-menu-popover";
import { Button } from "~/components/ui/button";
import { Select } from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { AGENT_EFFORT_LABELS, resolveAgentModelLabel } from "~/utils/agent-model-config";
import type { QuoteSection } from "~/utils/agent-quote";
import { bindImeCompositionHandlers, type ImeCompositionTracker } from "~/utils/ime";

interface ComposerPanelProps {
  hasElectron: boolean;
  isRunning: boolean;
  agentStatus: AgentRuntimeStatus | null;
  codex?: {
    status: CodexAgentStatus | null;
    model?: CodexAgentModel;
    effort: string;
    effortUnsupported: boolean;
    loading: boolean;
    ready: boolean;
    selectModel: (model: string) => void;
    selectEffort: (effort: string) => void;
  };
  composerSections: QuoteSection[];
  activeSection: QuoteSection;
  activeSectionId: string;
  activeComment: string;
  hasSendableContent: boolean;
  sectionTextareaRefs: RefObject<Map<string, HTMLTextAreaElement>>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  composerImeRef: RefObject<ImeCompositionTracker>;
  onFocusSection: (sectionId: string) => void;
  onSectionInputChange: (sectionId: string, value: string) => void;
  onSectionKeyDown: (
    e: ReactKeyboardEvent<HTMLTextAreaElement>,
    section: QuoteSection,
    index: number,
  ) => void;
  onRemoveSectionQuote: (sectionId: string) => void;
  onSend: () => void;
  onStopRun: () => void;
  // Slash skills
  isSlashOpen: boolean;
  onSetSlashOpen: (open: boolean) => void;
  onClearSlashQuery: () => void;
  filteredSkills: SkillManifest[];
  slashIndex: number;
  onSelectSkill: (skill: SkillManifest, withExample?: boolean) => void;
  onRefreshSkills: () => void;
  // Connectors
  ibkrMcpEnabled: boolean;
  enabledConnectors?: Record<AgentConnectorId, boolean>;
  connectorsState: AgentConnectorsState | null;
  isConnectorMenuOpen: boolean;
  onSetConnectorMenuOpen: (open: boolean) => void;
  connectorSaving: boolean;
  connectorAuthorizing: boolean;
  connectorAuthorizingId?: AgentConnectorId | null;
  authorizingByConnector?: Partial<Record<AgentConnectorId, boolean>>;
  connectorError: string | null;
  ibkrMcpTools: IbMcpToolInfo[];
  ibkrMcpToolsLoading: boolean;
  connectorTools?: Partial<Record<AgentConnectorId, IbMcpToolInfo[]>>;
  connectorToolsLoading?: Partial<Record<AgentConnectorId, boolean>>;
  moomooStatus?: MoomooCliStatus | null;
  moomooChecking?: boolean;
  moomooUpdating?: boolean;
  moomooLoggingIn?: boolean;
  moomooError?: string | null;
  moomooUpdateResult?: AgentCliUpdateResult | null;
  onRefreshMoomooStatus?: () => void;
  onUpdateMoomooCli?: () => void;
  onLoginMoomooCli?: () => void;
  onRefreshConnectors: () => void;
  onRefreshIbkrMcpTools: () => void;
  onRefreshConnectorTools?: (connectorId: AgentConnectorId) => void;
  onToggleIbkrConnector: (nextEnabled: boolean) => void;
  onAuthorizeIbkrConnector: () => void;
  onToggleConnector?: (connectorId: AgentConnectorId, nextEnabled: boolean) => void;
  onAuthorizeConnector?: (connectorId: AgentConnectorId) => void;
  // Reasoning effort & Agy model
  effort: AgentReasoningEffort;
  onSelectEffort: (level: AgentReasoningEffort) => void;
  agyModelId?: string;
  onSelectAgyModel?: (modelId: string) => void;
}

/**
 * Multi-section Agent Chat composer with quote pills, IME-safe inputs,
 * slash-skill menu, IBKR connector popover, effort selector, and send/stop controls.
 */
export function ComposerPanel({
  hasElectron,
  isRunning,
  agentStatus,
  codex,
  composerSections,
  activeSection,
  activeSectionId,
  activeComment,
  hasSendableContent,
  sectionTextareaRefs,
  inputRef,
  composerImeRef,
  onFocusSection,
  onSectionInputChange,
  onSectionKeyDown,
  onRemoveSectionQuote,
  onSend,
  onStopRun,
  isSlashOpen,
  onSetSlashOpen,
  onClearSlashQuery,
  filteredSkills,
  slashIndex,
  onSelectSkill,
  onRefreshSkills,
  ibkrMcpEnabled,
  enabledConnectors,
  connectorsState,
  isConnectorMenuOpen,
  onSetConnectorMenuOpen,
  connectorSaving,
  connectorAuthorizing,
  connectorAuthorizingId = null,
  authorizingByConnector,
  connectorError,
  ibkrMcpTools,
  ibkrMcpToolsLoading,
  connectorTools,
  connectorToolsLoading,
  moomooStatus = null,
  moomooChecking = false,
  moomooUpdating = false,
  moomooLoggingIn = false,
  moomooError = null,
  moomooUpdateResult = null,
  onRefreshMoomooStatus,
  onUpdateMoomooCli,
  onLoginMoomooCli,
  onRefreshConnectors,
  onRefreshIbkrMcpTools,
  onRefreshConnectorTools,
  onToggleIbkrConnector,
  onAuthorizeIbkrConnector,
  onToggleConnector,
  onAuthorizeConnector,
  effort,
  onSelectEffort,
  agyModelId,
  onSelectAgyModel,
}: ComposerPanelProps) {
  const [isEffortMenuOpen, setIsEffortMenuOpen] = useState(false);

  const skillsPopoverRef = useRef<HTMLDivElement>(null);
  const skillsButtonRef = useRef<HTMLButtonElement>(null);
  const connectorMenuRef = useRef<HTMLDivElement>(null);
  const effortMenuRef = useRef<HTMLDivElement>(null);

  // Close open popovers (Skills, Connectors, Model/Effort) on outside click or Escape
  useEffect(() => {
    if (!isSlashOpen && !isConnectorMenuOpen && !isEffortMenuOpen) return;

    const handlePointerDown = (event: MouseEvent | PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;

      if (isSlashOpen) {
        const inPopover = skillsPopoverRef.current?.contains(target);
        const inButton = skillsButtonRef.current?.contains(target);
        const inSlashInput = inputRef.current?.contains(target) && activeComment.startsWith("/");
        if (!inPopover && !inButton && !inSlashInput) {
          onSetSlashOpen(false);
        }
      }

      if (isConnectorMenuOpen && !connectorMenuRef.current?.contains(target)) {
        onSetConnectorMenuOpen(false);
      }

      if (isEffortMenuOpen && !effortMenuRef.current?.contains(target)) {
        setIsEffortMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onSetSlashOpen(false);
        onSetConnectorMenuOpen(false);
        setIsEffortMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [
    activeComment,
    inputRef,
    isConnectorMenuOpen,
    isEffortMenuOpen,
    isSlashOpen,
    onSetConnectorMenuOpen,
    onSetSlashOpen,
  ]);

  return (
    <div className="relative px-8 py-4 border-t" style={{ borderColor: "var(--shell-border)" }}>
      <div className="mx-auto w-full max-w-4xl relative">
        {/* Slash Skills Popover Menu */}
        {isSlashOpen && (
          <div ref={skillsPopoverRef}>
            <SkillMenuPopover
              skills={filteredSkills}
              selectedIndex={slashIndex}
              onSelectSkill={onSelectSkill}
              onClose={() => onSetSlashOpen(false)}
            />
          </div>
        )}

        {/* Composer Card */}
        <div
          className="flex flex-col rounded-2xl border bg-white/80 dark:bg-slate-950/70 p-3 transition focus-within:border-cyan-500/60 focus-within:ring-1 focus-within:ring-cyan-500/30 shadow-xs"
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
            {composerSections.map((sec, index) => {
              const hasQuote = Boolean(sec.quote);
              const isMulti = composerSections.length > 1;
              return (
                <div
                  key={sec.id}
                  className={cn(
                    "flex flex-wrap items-start gap-x-2 gap-y-1.5 px-1.5 py-1",
                    index > 0 && "pt-2",
                  )}
                >
                  {sec.quote ? (
                    <ComposerQuotePill
                      quote={sec.quote}
                      onRemove={() => onRemoveSectionQuote(sec.id)}
                    />
                  ) : null}

                  <Textarea
                    ref={(el) => {
                      if (el) {
                        sectionTextareaRefs.current.set(sec.id, el);
                        if (sec.id === activeSectionId || index === composerSections.length - 1) {
                          inputRef.current = el;
                        }
                      } else {
                        sectionTextareaRefs.current.delete(sec.id);
                      }
                    }}
                    value={sec.comment}
                    onFocus={() => onFocusSection(sec.id)}
                    onChange={(e) => onSectionInputChange(sec.id, e.target.value)}
                    {...bindImeCompositionHandlers(composerImeRef.current)}
                    onKeyDown={(e) => onSectionKeyDown(e, sec, index)}
                    placeholder={
                      !hasElectron
                        ? "Agent 仅在 Electron 桌面端可用。"
                        : hasQuote
                          ? isMulti
                            ? `针对此引用的评论 (${index + 1}/${composerSections.length})...`
                            : "针对引用内容继续追问..."
                          : isMulti
                            ? "继续输入补充内容..."
                            : "输入研究问题，或键入 / 调用技能"
                    }
                    disabled={!hasElectron || isRunning}
                    rows={hasQuote || isMulti ? 1 : 2}
                    className={cn(
                      "min-w-[180px] flex-1 resize-none border-0 bg-transparent px-0.5 py-0.5 text-sm leading-6 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 shadow-none outline-hidden focus-visible:ring-0 disabled:opacity-50",
                      hasQuote || isMulti ? "min-h-7" : "min-h-12",
                    )}
                    style={{ maxHeight: "160px" }}
                    onInput={(e) => {
                      const el = e.currentTarget;
                      el.style.height = "auto";
                      el.style.height = Math.min(el.scrollHeight, 160) + "px";
                    }}
                  />
                </div>
              );
            })}
          </div>

          {/* Bottom Action Bar inside the composer card */}
          <div className="flex items-center justify-between pt-1.5 px-0.5">
            <div className="flex items-center gap-2">
              {/* Plus button for skills */}
              <Button
                ref={skillsButtonRef}
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  const nextOpen = !isSlashOpen;
                  if (!activeComment.startsWith("/")) {
                    onSectionInputChange(activeSection.id, "/" + activeComment);
                    onClearSlashQuery();
                  }
                  onSetSlashOpen(nextOpen);
                  onSetConnectorMenuOpen(false);
                  setIsEffortMenuOpen(false);
                  if (nextOpen) {
                    onRefreshSkills();
                  }
                  const el = sectionTextareaRefs.current.get(activeSection.id) || inputRef.current;
                  el?.focus();
                }}
                className={cn(
                  "h-7 px-2.5 text-xs rounded-full transition-colors flex items-center gap-1 border border-slate-200/80 dark:border-slate-800",
                  isSlashOpen
                    ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-400/50"
                    : "text-slate-500 hover:text-cyan-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-900",
                )}
                title="浏览并加载 Skills (或在输入框中直接输入 /)"
              >
                <span className="text-sm font-semibold leading-none">+</span>
                <span className="text-[11px] font-medium">Skills</span>
              </Button>

              {/* Connectors selector (IBKR / Longbridge / Robinhood MCP + Moomoo CLI) */}
              {(() => {
                const ibkrOn = enabledConnectors?.ibkrMcp ?? ibkrMcpEnabled;
                const longbridgeOn = Boolean(enabledConnectors?.longbridgeMcp);
                const robinhoodOn = Boolean(enabledConnectors?.robinhoodMcp);
                const ibkrConnected = Boolean(connectorsState?.ibkrMcp?.auth?.connected);
                const longbridgeConnected = Boolean(
                  connectorsState?.longbridgeMcp?.auth?.connected,
                );
                const robinhoodConnected = Boolean(connectorsState?.robinhoodMcp?.auth?.connected);
                const moomooReady = Boolean(
                  moomooStatus?.installed &&
                  moomooStatus?.loggedIn &&
                  !moomooStatus?.expired &&
                  moomooStatus?.apiReachable !== false,
                );
                const moomooWarning = Boolean(
                  moomooStatus?.installed &&
                  (moomooStatus?.expired ||
                    moomooStatus?.status === "error" ||
                    moomooStatus?.apiReachable === false),
                );
                const hasWarning =
                  (ibkrOn && !ibkrConnected) ||
                  (longbridgeOn && !longbridgeConnected) ||
                  (robinhoodOn && !robinhoodConnected) ||
                  moomooWarning;
                const hasHealthy =
                  (ibkrOn && ibkrConnected) ||
                  (longbridgeOn && longbridgeConnected) ||
                  (robinhoodOn && robinhoodConnected) ||
                  moomooReady;
                const activeNames = [
                  ibkrOn ? "IBKR" : null,
                  longbridgeOn ? "长桥" : null,
                  robinhoodOn ? "Robinhood" : null,
                  moomooReady ? "Moomoo" : null,
                ].filter(Boolean);
                const pillLabel =
                  activeNames.length > 0 ? `连接器 · ${activeNames.join(" + ")}` : "连接器";

                return (
                  <div ref={connectorMenuRef} className="relative">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const nextOpen = !isConnectorMenuOpen;
                        onSetConnectorMenuOpen(nextOpen);
                        setIsEffortMenuOpen(false);
                        onSetSlashOpen(false);
                        if (nextOpen && hasElectron) {
                          onRefreshConnectors();
                        }
                      }}
                      className={cn(
                        "h-7 px-2.5 text-xs rounded-full transition-colors flex items-center gap-1.5 border",
                        hasWarning
                          ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/40"
                          : hasHealthy
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/40"
                            : isConnectorMenuOpen
                              ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-400/50"
                              : "border-slate-200/80 dark:border-slate-800 text-slate-500 hover:text-cyan-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-900",
                      )}
                      title="配置连接器与查看状态 (IBKR / Longbridge / Robinhood MCP & Moomoo CLI)"
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full inline-block",
                          hasWarning
                            ? "bg-amber-500"
                            : hasHealthy
                              ? "bg-emerald-500"
                              : "bg-slate-400",
                        )}
                      />
                      <span className="text-[11px] font-medium">{pillLabel}</span>
                      <span className="text-[9px] text-slate-400 leading-none">▾</span>
                    </Button>

                    {isConnectorMenuOpen && (
                      <ConnectorMenuPopover
                        ibkrEnabled={ibkrMcpEnabled}
                        ibkrAuth={connectorsState?.ibkrMcp?.auth ?? null}
                        endpoint={
                          connectorsState?.ibkrMcp?.endpoint ||
                          "https://api.ibkr.com/v1/api/mcp-public"
                        }
                        enabledConnectors={enabledConnectors}
                        connectorsState={connectorsState}
                        hasElectron={hasElectron}
                        bridgeSupported={Boolean(
                          hasElectron &&
                          typeof window !== "undefined" &&
                          window.electronAPI?.ib?.listMcpTools,
                        )}
                        brokerBridgeSupported={Boolean(
                          hasElectron &&
                          typeof window !== "undefined" &&
                          window.electronAPI?.brokerMcp?.listTools,
                        )}
                        saving={connectorSaving}
                        authorizing={connectorAuthorizing}
                        authorizingId={connectorAuthorizingId}
                        authorizingByConnector={authorizingByConnector}
                        errorMessage={connectorError}
                        mcpTools={ibkrMcpTools}
                        toolsLoading={ibkrMcpToolsLoading}
                        connectorTools={connectorTools}
                        connectorToolsLoading={connectorToolsLoading}
                        moomooStatus={moomooStatus}
                        moomooChecking={moomooChecking}
                        moomooUpdating={moomooUpdating}
                        moomooLoggingIn={moomooLoggingIn}
                        moomooError={moomooError}
                        moomooUpdateResult={moomooUpdateResult}
                        moomooSupported={Boolean(
                          hasElectron &&
                          typeof window !== "undefined" &&
                          window.electronAPI?.ib?.getMoomooCliStatus,
                        )}
                        moomooUpdateSupported={Boolean(
                          hasElectron &&
                          typeof window !== "undefined" &&
                          window.electronAPI?.ib?.updateMoomooCli,
                        )}
                        moomooLoginSupported={Boolean(
                          hasElectron &&
                          typeof window !== "undefined" &&
                          window.electronAPI?.ib?.loginMoomooCli,
                        )}
                        onRefreshMoomoo={onRefreshMoomooStatus}
                        onUpdateMoomoo={onUpdateMoomooCli}
                        onLoginMoomoo={onLoginMoomooCli}
                        onRefreshTools={onRefreshIbkrMcpTools}
                        onRefreshConnectorTools={onRefreshConnectorTools}
                        onToggleIbkr={onToggleIbkrConnector}
                        onAuthorizeIbkr={onAuthorizeIbkrConnector}
                        onToggleConnector={onToggleConnector}
                        onAuthorizeConnector={onAuthorizeConnector}
                        onClose={() => onSetConnectorMenuOpen(false)}
                      />
                    )}
                  </div>
                );
              })()}

              {/* Runtime Engine & Model + Reasoning Effort Selector (Gemini Style) */}
              {codex ? (
                <>
                  <Select
                    aria-label="Codex 模型"
                    className="h-7 w-auto max-w-44 appearance-auto rounded-full px-2 py-0 text-xs"
                    value={codex.model?.id ?? ""}
                    disabled={!codex.ready || isRunning}
                    onChange={(event) => codex.selectModel(event.currentTarget.value)}
                  >
                    {!codex.model && (
                      <option value="">
                        {codex.loading || !codex.status ? "加载模型…" : "无可用模型"}
                      </option>
                    )}
                    {codex.status?.models.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.label}
                      </option>
                    ))}
                  </Select>
                  {Boolean(codex.model?.efforts.length) && (
                    <Select
                      aria-label="Codex 推理强度"
                      className="h-7 w-auto appearance-auto rounded-full px-2 py-0 text-xs"
                      value={codex.effort}
                      disabled={!codex.ready || isRunning}
                      onChange={(event) => codex.selectEffort(event.currentTarget.value)}
                    >
                      {codex.effortUnsupported && (
                        <option value={codex.effort} disabled>
                          {codex.effort}（当前模型不支持）
                        </option>
                      )}
                      {codex.model?.efforts.map((item) => (
                        <option key={item.value} value={item.value} title={item.description}>
                          {item.value[0]?.toUpperCase()}
                          {item.value.slice(1)}
                        </option>
                      ))}
                    </Select>
                  )}
                </>
              ) : (
                <div ref={effortMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEffortMenuOpen(!isEffortMenuOpen);
                      onSetConnectorMenuOpen(false);
                      onSetSlashOpen(false);
                    }}
                    className={cn(
                      "h-7 px-2.5 text-xs rounded-full transition-colors flex items-center gap-1.5 border border-slate-200/80 dark:border-slate-800 select-none cursor-pointer",
                      isEffortMenuOpen
                        ? "bg-cyan-50/80 dark:bg-cyan-950/40 border-cyan-400/50 text-cyan-700 dark:text-cyan-300"
                        : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900",
                    )}
                    title="设置模型思考推演强度 (Reasoning Effort)"
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full inline-block",
                        isRunning
                          ? "bg-cyan-500 animate-pulse"
                          : agentStatus?.agyAvailable
                            ? "bg-emerald-500"
                            : "bg-slate-400",
                      )}
                    />
                    <span className="font-mono text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      {resolveAgentModelLabel(agentStatus, agyModelId)}
                    </span>
                    <span className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-400">
                      {AGENT_EFFORT_LABELS[effort]}
                    </span>
                    <span className="text-[9px] text-slate-400 leading-none">▾</span>
                  </button>

                  {isEffortMenuOpen && (
                    <EffortMenuPopover
                      modelId={agyModelId}
                      onSelectModel={onSelectAgyModel}
                      effort={effort}
                      onSelectEffort={(level) => {
                        onSelectEffort(level);
                        setIsEffortMenuOpen(false);
                      }}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Right: Circular Send Button or Stop Button */}
            <div className="flex items-center gap-2">
              {isRunning ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onStopRun}
                  className="h-8 px-3 rounded-full text-xs font-semibold border-amber-500/40 text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 gap-1"
                >
                  <span className="h-2 w-2 rounded-xs bg-amber-500 inline-block" />
                  停止
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={onSend}
                  disabled={
                    !hasSendableContent ||
                    !hasElectron ||
                    (codex && (!codex.ready || codex.effortUnsupported))
                  }
                  className="h-8 w-8 p-0 rounded-full bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-40 transition-all flex items-center justify-center shadow-xs"
                  title="发送消息 (Enter)"
                >
                  <span className="text-sm font-bold leading-none">↑</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
