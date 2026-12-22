import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { AgentIcon, ReportsIcon } from "~/components/ui/icons";
import { Select } from "~/components/ui/select";
import { cn } from "~/lib/utils";

interface AgentHeaderProps {
  agentStatus: AgentRuntimeStatus | null;
  hasElectron: boolean;
  cli?: AgentCli;
  codexStatus?: CodexAgentStatus | null;
  codexLoading?: boolean;
  isRunning?: boolean;
  onSelectCli?: (cli: AgentCli) => void;
  sidebarOpen: boolean;
  graphDrawerOpen?: boolean;
  defaultAdvancedOpen?: boolean;
  checkingUpdate?: boolean;
  updateResult?: AgentCliUpdateResult | null;
  activeProject?: AgentProject | null;
  hasSystemPrompt?: boolean;
  hasProjectPrompt?: boolean;
  canInspectTools?: boolean;
  onToggleSidebar: () => void;
  onToggleGraphDrawer?: () => void;
  onRefreshStatus: () => void;
  onCheckUpdate?: () => void;
  onOpenSystemPrompt?: () => void;
  onOpenProjectPrompt?: () => void;
  onEditActiveProject?: (project: AgentProject) => void;
  onOpenToolInspect?: () => void;
}

export function AgentHeader({
  agentStatus,
  hasElectron,
  cli = "agy",
  codexStatus = null,
  codexLoading = false,
  isRunning = false,
  onSelectCli,
  sidebarOpen,
  graphDrawerOpen = false,
  defaultAdvancedOpen = false,
  checkingUpdate = false,
  updateResult = null,
  activeProject = null,
  hasSystemPrompt = false,
  hasProjectPrompt = false,
  canInspectTools = false,
  onToggleSidebar,
  onToggleGraphDrawer,
  onRefreshStatus,
  onCheckUpdate,
  onOpenSystemPrompt,
  onOpenProjectPrompt,
  onEditActiveProject,
  onOpenToolInspect,
}: AgentHeaderProps) {
  const [advancedOpen, setAdvancedOpen] = useState(defaultAdvancedOpen);
  const advancedRef = useRef<HTMLDivElement>(null);
  const advancedTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!advancedOpen || typeof document === "undefined") return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !advancedRef.current?.contains(target)) {
        setAdvancedOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAdvancedOpen(false);
        advancedTriggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [advancedOpen]);

  const cliAvailable = cli === "codex" ? codexStatus?.available : agentStatus?.agyAvailable;
  const codexLabel =
    codexLoading || (!codexStatus && cli === "codex")
      ? "检测中…"
      : codexStatus?.error
        ? "模型加载失败"
        : codexStatus
          ? cliStatusLabel(codexStatus.available, codexStatus.version)
          : "";
  const agyLabel = agentStatus
    ? cliStatusLabel(Boolean(agentStatus.agyAvailable), agentStatus.agyVersion)
    : "检测中…";

  const statusIndicator = (() => {
    if (!hasElectron) {
      return { dot: "bg-slate-400", text: "Web 只读模式" };
    }
    if (cli === "codex") {
      if (codexLoading || !codexStatus) {
        return { dot: "bg-slate-400", text: "Codex · 检测中" };
      }
      if (codexStatus.error) {
        return { dot: "bg-rose-500", text: "Codex · 异常" };
      }
      if (codexStatus.available) {
        return {
          dot: isRunning ? "bg-cyan-500 animate-pulse" : "bg-emerald-500",
          text: codexStatus.version ? `Codex · v${codexStatus.version}` : "Codex · 就绪",
        };
      }
      return { dot: "bg-rose-500", text: "Codex · 未检测到" };
    }
    if (!agentStatus) {
      return { dot: "bg-slate-400", text: "Agy · 检测中" };
    }
    if (agentStatus.agyAvailable) {
      return {
        dot: isRunning ? "bg-cyan-500 animate-pulse" : "bg-emerald-500",
        text: agentStatus.agyVersion ? `Agy · v${agentStatus.agyVersion}` : "Agy · 就绪",
      };
    }
    return { dot: "bg-rose-500", text: "Agy · 未检测到" };
  })();

  const hasPromptOrInspect = Boolean(
    onOpenSystemPrompt || onOpenProjectPrompt || onOpenToolInspect,
  );

  return (
    <header className="app-header" style={advancedOpen ? { zIndex: 45 } : undefined}>
      <div className="flex items-center gap-3 min-w-0">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={onToggleSidebar}
          aria-pressed={sidebarOpen}
          aria-label={sidebarOpen ? "收起历史会话" : "展开历史会话"}
          title={sidebarOpen ? "收起历史会话" : "展开历史会话"}
          className="size-8 shrink-0 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect width="18" height="18" x="3" y="3" rx="2" />
            <path d="M9 3v18" />
          </svg>
        </Button>

        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30">
          <AgentIcon size={18} />
        </div>

        <div className="min-w-0 flex items-center gap-3">
          <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
            Agent Alpha
          </h1>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 shrink-0">
            <span className={cn("size-1.5 rounded-full shrink-0", statusIndicator.dot)} />
            <span className="font-mono tabular-nums">{statusIndicator.text}</span>
          </span>
          {hasElectron && cli === "codex" && codexStatus?.error && !codexLoading && (
            <span
              role="status"
              title={codexStatus.error}
              className="max-w-56 truncate text-xs text-rose-600 dark:text-rose-400"
            >
              {codexStatus.error}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {activeProject && onEditActiveProject ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onEditActiveProject(activeProject)}
            className="h-8 px-2.5 text-xs gap-1.5 max-w-44 text-slate-600 dark:text-slate-300"
            title={`编辑项目「${activeProject.name}」的名称与专属提示词`}
          >
            <span className="truncate">{activeProject.name}</span>
            {activeProject.prompt.trim() ? (
              <span className="size-1.5 rounded-full bg-cyan-500 shrink-0" />
            ) : null}
          </Button>
        ) : null}

        <div ref={advancedRef} className="relative">
          <Button
            ref={advancedTriggerRef}
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={advancedOpen}
            aria-haspopup="dialog"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            className={cn(
              "h-8 px-2.5 text-xs gap-1.5 rounded-xl",
              advancedOpen
                ? "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
                : "text-slate-600 dark:text-slate-300",
            )}
          >
            <span>高级</span>
            {(hasSystemPrompt || hasProjectPrompt) && (
              <span className="size-1.5 rounded-full bg-cyan-500 shrink-0" />
            )}
            <span className="text-[10px] text-slate-400 leading-none">▾</span>
          </Button>

          {advancedOpen && (
            <div
              role="dialog"
              aria-label="引擎与会话高级设置"
              className="absolute right-0 top-full mt-2 z-50 w-80 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-xl overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
            >
              {hasElectron ? (
                <div className="px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      运行引擎
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isRunning || checkingUpdate || (cli === "codex" && codexLoading)}
                        onClick={onRefreshStatus}
                        className="h-6 px-2 text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                      >
                        重新检测
                      </Button>
                      {cliAvailable && onCheckUpdate && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={
                            isRunning || checkingUpdate || (cli === "codex" && codexLoading)
                          }
                          onClick={onCheckUpdate}
                          className="h-6 px-2 text-[11px] text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300"
                          title={`调用本机 ${cli} update 检查并应用可用更新`}
                        >
                          {checkingUpdate ? "检查中..." : "检查更新"}
                        </Button>
                      )}
                    </div>
                  </div>

                  <Select
                    aria-label="Agent CLI"
                    className="h-8 w-full appearance-auto px-2.5 py-0 font-mono text-xs"
                    value={cli}
                    disabled={isRunning || checkingUpdate}
                    onChange={(event) => {
                      const next = event.currentTarget.value;
                      if (next === "agy" || next === "codex") onSelectCli?.(next);
                    }}
                  >
                    <option value="agy">本机 Agy · {agyLabel}</option>
                    <option value="codex">本机 Codex{codexLabel ? ` · ${codexLabel}` : ""}</option>
                  </Select>

                  {updateResult && (
                    <p
                      className={cn(
                        "text-[11px] font-mono leading-snug break-words",
                        !updateResult.ok
                          ? "text-rose-600 dark:text-rose-400"
                          : updateResult.updated
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-cyan-600 dark:text-cyan-400",
                      )}
                      title={updateResult.message}
                    >
                      {!updateResult.ok
                        ? updateResult.message || "更新检查失败"
                        : updateResult.updated
                          ? `已更新 ${updateResult.previousVersion ? `v${updateResult.previousVersion} → ` : ""}v${updateResult.currentVersion}`
                          : updateResult.upToDate
                            ? `已是最新${updateResult.currentVersion ? ` v${updateResult.currentVersion}` : ""}`
                            : updateResult.message || "检查完成"}
                    </p>
                  )}
                </div>
              ) : null}

              {hasPromptOrInspect ? (
                <div className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                  {onOpenSystemPrompt ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAdvancedOpen(false);
                        onOpenSystemPrompt();
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-left text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <span>系统提示词</span>
                        {hasSystemPrompt ? (
                          <span className="size-1.5 rounded-full bg-cyan-500 shrink-0" />
                        ) : null}
                      </span>
                      <span className="text-[11px] text-slate-400">全局规范 ›</span>
                    </button>
                  ) : onOpenProjectPrompt ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAdvancedOpen(false);
                        onOpenProjectPrompt();
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-left text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <span>项目提示词</span>
                        {hasProjectPrompt ? (
                          <span className="size-1.5 rounded-full bg-cyan-500 shrink-0" />
                        ) : null}
                      </span>
                      <span className="text-[11px] text-slate-400">编辑 ›</span>
                    </button>
                  ) : null}

                  {onOpenToolInspect ? (
                    <button
                      type="button"
                      disabled={!canInspectTools}
                      onClick={() => {
                        setAdvancedOpen(false);
                        onOpenToolInspect();
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-left text-xs text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/50 disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer"
                      title="查看当前会话 IBKR MCP 与 Moomoo CLI 的工具调用明细与耗时对比"
                    >
                      <span>工具耗时</span>
                      <span className="text-[11px] text-slate-400">MCP / CLI ›</span>
                    </button>
                  ) : null}
                </div>
              ) : !hasElectron ? (
                <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  仅桌面端支持本地运行引擎配置。
                </div>
              ) : null}
            </div>
          )}
        </div>

        {onToggleGraphDrawer ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={graphDrawerOpen}
            onClick={onToggleGraphDrawer}
            className={cn(
              "h-8 px-3 rounded-xl text-xs gap-1.5 shrink-0",
              graphDrawerOpen &&
                "border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
            )}
          >
            <ReportsIcon size={14} />
            <span>{graphDrawerOpen ? "收起图谱" : "Ticker Graph"}</span>
          </Button>
        ) : null}
      </div>
    </header>
  );
}

function cliStatusLabel(available: boolean, version?: string | null) {
  if (!available) return "未检测到";
  return version ? `就绪 v${version}` : "就绪";
}
