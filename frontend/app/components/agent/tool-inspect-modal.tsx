import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { formatTime } from "~/utils/agent-strategy-parser";
import {
  classifyToolCall,
  deriveProviderSummary,
  formatDurationCompact,
  formatToolDisplayName,
  getToolProviderLabel,
  summarizeToolArgsInline,
  type ToolProviderKind,
} from "~/utils/agent-tool-classification";

interface ToolInspectModalProps {
  isOpen: boolean;
  conversationId: string | null;
  conversationTitle?: string;
  hasElectron: boolean;
  onClose: () => void;
}

export function formatInspectCallDurationLabel(status: string, elapsedMs: number | null): string {
  if (elapsedMs !== null) {
    return formatDurationCompact(elapsedMs);
  }
  switch (status) {
    case "pending":
      return "进行中";
    case "cancelled":
      return "已取消";
    case "error":
      return "已中断";
    default:
      return "未返回";
  }
}

function getProviderBadgeClass(provider: ToolProviderKind): string {
  switch (provider) {
    case "ibkr_mcp":
    case "longbridge_mcp":
    case "robinhood_mcp":
      return "border-slate-300/80 bg-slate-100/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200";
    case "moomoo_cli":
      return "border-slate-300/80 bg-slate-50/90 text-slate-600 dark:border-slate-700/80 dark:bg-slate-900/60 dark:text-slate-300";
    default:
      return "border-slate-300/70 dark:border-slate-700 text-slate-600 dark:text-slate-300";
  }
}

export function buildToolInspectionMarkdown(inspection: ConversationInspection): string {
  const providers = deriveProviderSummary(inspection);
  const lines: string[] = [
    `# Agent 工具调用与耗时分析 — ${inspection.title || inspection.conversationId}`,
    `> Conversation ID: ${inspection.conversationId}${inspection.agyConversationId ? ` (Agy: ${inspection.agyConversationId})` : ""}`,
    `> 涉及技能: ${inspection.skillsUsed.length ? inspection.skillsUsed.join(", ") : "无"} · 工具调用总计: ${inspection.toolCalls.length} 次`,
    "",
    "## 渠道耗时对比",
  ];

  if (providers.length === 0) {
    lines.push("- 暂无工具调用记录");
  } else {
    for (const p of providers) {
      const avg = p.avgElapsedMs !== null ? formatDurationCompact(p.avgElapsedMs) : "—";
      lines.push(
        `- **${getToolProviderLabel(p.provider)}**: ${p.count} 次（失败 ${p.errorCount}）· 累计 ${formatDurationCompact(p.totalElapsedMs)} · 平均 ${avg}`,
      );
    }
  }

  if (inspection.toolSummary.length > 0) {
    lines.push("", "## 接口 / 子命令聚合");
    for (const row of inspection.toolSummary) {
      const provider = row.provider || classifyToolCall(row).provider;
      const avg =
        row.count > 0 ? formatDurationCompact(Math.round(row.totalElapsedMs / row.count)) : "—";
      lines.push(
        `- [${getToolProviderLabel(provider)}] \`${formatToolDisplayName(row.skillId, row.actionId)}\`: ${row.count} 次（失败 ${row.errorCount}）· 累计 ${formatDurationCompact(row.totalElapsedMs)} · 均耗 ${avg}`,
      );
    }
  }

  return lines.join("\n");
}

/**
 * Modal displaying per-session tool execution telemetry, comparing IBKR MCP vs Moomoo CLI
 * call counts, latencies, failure counts, per-action breakdown, and raw call timeline.
 */
export function ToolInspectModal({
  isOpen,
  conversationId,
  conversationTitle,
  hasElectron,
  onClose,
}: ToolInspectModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspection, setInspection] = useState<ConversationInspection | null>(null);
  const [providerFilter, setProviderFilter] = useState<ToolProviderKind | "all">("all");
  const [expandedCallKey, setExpandedCallKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const requestSeqRef = useRef(0);
  const isOpenRef = useRef(isOpen);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  isOpenRef.current = isOpen;

  const loadInspection = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    if (!hasElectron || !conversationId || !window.electronAPI?.agent?.inspectConversation) {
      setInspection(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await window.electronAPI.agent.inspectConversation(conversationId);
      if (requestSeqRef.current !== seq || !isOpenRef.current) return;
      setInspection(result);
    } catch (err) {
      if (requestSeqRef.current !== seq || !isOpenRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [conversationId, hasElectron]);

  useEffect(() => {
    if (!isOpen) {
      requestSeqRef.current += 1;
      setLoading(false);
      return;
    }
    setProviderFilter("all");
    setExpandedCallKey(null);
    setCopied(false);
    void loadInspection();
  }, [isOpen, loadInspection]);

  useEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const providerSummary = useMemo(
    () => (inspection ? deriveProviderSummary(inspection) : []),
    [inspection],
  );

  const totalToolElapsedMs = useMemo(
    () => providerSummary.reduce((sum, item) => sum + item.totalElapsedMs, 0),
    [providerSummary],
  );

  const filteredToolCalls = useMemo(() => {
    if (!inspection) return [];
    const list = inspection.toolCalls || [];
    if (providerFilter === "all") return list;
    return list.filter((call) => classifyToolCall(call).provider === providerFilter);
  }, [inspection, providerFilter]);

  const filteredToolSummary = useMemo(() => {
    if (!inspection) return [];
    const list = inspection.toolSummary || [];
    if (providerFilter === "all") return list;
    return list.filter(
      (row) => (row.provider || classifyToolCall(row).provider) === providerFilter,
    );
  }, [inspection, providerFilter]);

  if (!isOpen) return null;

  const handleCopySummary = () => {
    if (!inspection) return;
    const md = buildToolInspectionMarkdown(inspection);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(md);
      setCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="会话工具调用与耗时诊断"
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/50">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                工具调用与耗时分析
              </h3>
              {inspection?.title || conversationTitle ? (
                <Badge variant="secondary" className="text-[11px] max-w-[260px] truncate">
                  {inspection?.title || conversationTitle}
                </Badge>
              ) : null}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate font-mono">
              {conversationId || "未选择会话"}
              {inspection?.agyConversationId ? ` · agy:${inspection.agyConversationId}` : ""}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {inspection ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleCopySummary}
                className="h-7 px-2.5 text-xs"
              >
                {copied ? "✓ 已复制" : "复制摘要"}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading || !hasElectron || !conversationId}
              onClick={() => void loadInspection()}
              className="h-7 px-2.5 text-xs"
            >
              {loading ? "读取中..." : "刷新"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onClose}
              aria-label="关闭"
              className="h-7 px-2 text-xs"
            >
              ✕
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {!hasElectron ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              当前处于 Web 模式，仅 Electron 桌面端可读取本地会话审计记录。
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
              读取诊断信息失败：{error}
            </div>
          ) : loading && !inspection ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              正在读取当前会话工具调用与耗时日志...
            </div>
          ) : !inspection ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              暂无可展示的会话诊断数据。
            </div>
          ) : (
            <>
              {/* Provider comparison cards */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    渠道对比（IBKR MCP vs Moomoo CLI）
                  </h4>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      共 {inspection.toolCalls.length} 次工具调用 · 累计{" "}
                      <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                        {formatDurationCompact(totalToolElapsedMs)}
                      </span>
                    </span>
                  </div>
                </div>

                {providerSummary.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-4 text-xs text-slate-500 dark:text-slate-400 text-center">
                    当前会话尚未触发外部工具或 CLI 调用。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(
                      [
                        "moomoo_cli",
                        "ibkr_mcp",
                        ...(providerSummary.some((p) => p.provider === "longbridge_mcp")
                          ? (["longbridge_mcp"] as const)
                          : []),
                        ...(providerSummary.some((p) => p.provider === "robinhood_mcp")
                          ? (["robinhood_mcp"] as const)
                          : []),
                        "other",
                      ] as ToolProviderKind[]
                    ).map((prov) => {
                      const stats = providerSummary.find((p) => p.provider === prov);
                      const isActiveFilter = providerFilter === prov;
                      const sharePct =
                        stats && totalToolElapsedMs > 0
                          ? Math.round((stats.totalElapsedMs / totalToolElapsedMs) * 100)
                          : 0;
                      return (
                        <button
                          key={prov}
                          type="button"
                          disabled={!stats}
                          onClick={() => setProviderFilter(isActiveFilter ? "all" : prov)}
                          className={cn(
                            "rounded-xl border p-3 text-left transition-colors",
                            stats
                              ? "cursor-pointer hover:border-cyan-500/50"
                              : "opacity-45 cursor-default",
                            isActiveFilter
                              ? "border-cyan-500 bg-cyan-500/5"
                              : "border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Badge
                              variant="outline"
                              className={cn("text-[10px]", getProviderBadgeClass(prov))}
                            >
                              {getToolProviderLabel(prov)}
                            </Badge>
                            <span className="text-[10px] font-mono text-slate-400">
                              {stats ? `${sharePct}% 耗时` : "0 次"}
                            </span>
                          </div>
                          <div className="mt-2 flex items-baseline justify-between gap-2">
                            <span className="text-base font-semibold font-mono text-slate-900 dark:text-slate-100">
                              {stats ? formatDurationCompact(stats.totalElapsedMs) : "—"}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {stats ? `${stats.count} 次` : "未调用"}
                              {stats && stats.errorCount > 0 ? ` · ${stats.errorCount} 失败` : ""}
                            </span>
                          </div>
                          <div className="mt-1 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {stats && stats.avgElapsedMs !== null
                              ? `单次均耗 ${formatDurationCompact(stats.avgElapsedMs)}`
                              : "点击可按渠道筛选"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {inspection.skillsUsed.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      识别技能/来源:
                    </span>
                    {inspection.skillsUsed.map((skill) => (
                      <Badge key={skill} variant="secondary" className="text-[10px] font-mono">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                )}
              </section>

              {/* Grouped action summary */}
              {filteredToolSummary.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      按接口 / 子命令聚合（按总耗时降序）
                    </h4>
                    {providerFilter !== "all" && (
                      <button
                        type="button"
                        onClick={() => setProviderFilter("all")}
                        className="text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                      >
                        显示全部渠道
                      </button>
                    )}
                  </div>
                  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400">
                          <th className="py-2 px-3 font-medium">渠道</th>
                          <th className="py-2 px-3 font-medium">接口 / 命令</th>
                          <th className="py-2 px-3 font-medium text-right">次数</th>
                          <th className="py-2 px-3 font-medium text-right">失败</th>
                          <th className="py-2 px-3 font-medium text-right">总耗时</th>
                          <th className="py-2 px-3 font-medium text-right">平均耗时</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                        {filteredToolSummary.map((row) => {
                          const prov = row.provider || classifyToolCall(row).provider;
                          const avgMs =
                            row.count > 0 ? Math.round(row.totalElapsedMs / row.count) : 0;
                          return (
                            <tr
                              key={`${row.skillId}::${row.actionId}`}
                              className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30"
                            >
                              <td className="py-1.5 px-3 whitespace-nowrap">
                                <Badge
                                  variant="outline"
                                  className={cn("text-[10px]", getProviderBadgeClass(prov))}
                                >
                                  {getToolProviderLabel(prov)}
                                </Badge>
                              </td>
                              <td className="py-1.5 px-3 font-mono text-slate-800 dark:text-slate-200">
                                {formatToolDisplayName(row.skillId, row.actionId)}
                              </td>
                              <td className="py-1.5 px-3 text-right font-mono">{row.count}</td>
                              <td
                                className={cn(
                                  "py-1.5 px-3 text-right font-mono",
                                  row.errorCount > 0
                                    ? "text-rose-500 font-semibold"
                                    : "text-slate-400",
                                )}
                              >
                                {row.errorCount}
                              </td>
                              <td className="py-1.5 px-3 text-right font-mono font-medium text-slate-900 dark:text-slate-100">
                                {formatDurationCompact(row.totalElapsedMs)}
                              </td>
                              <td className="py-1.5 px-3 text-right font-mono text-slate-500 dark:text-slate-400">
                                {formatDurationCompact(avgMs)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Individual tool call records */}
              {filteredToolCalls.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    单次调用明细（{filteredToolCalls.length} 条）
                  </h4>
                  <div className="space-y-1.5">
                    {filteredToolCalls.map((call, idx) => {
                      const classified = classifyToolCall(call);
                      const rowKey = call.callId || `${call.runId || "run"}_${idx}`;
                      const isExpanded = expandedCallKey === rowKey;
                      const label = formatToolDisplayName(
                        classified.displaySkillId,
                        classified.displayActionId,
                      );
                      const inlineArgs = summarizeToolArgsInline(call.args);
                      return (
                        <div
                          key={rowKey}
                          className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedCallKey(isExpanded ? null : rowKey)}
                            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs cursor-pointer hover:bg-slate-100/60 dark:hover:bg-slate-900/60 transition-colors"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  "font-mono text-[10px] shrink-0",
                                  call.status === "error"
                                    ? "text-rose-500"
                                    : call.status === "success"
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : call.status === "pending"
                                        ? "text-cyan-500"
                                        : "text-amber-500",
                                )}
                              >
                                {call.status === "error"
                                  ? "✕"
                                  : call.status === "success"
                                    ? "✓"
                                    : call.status === "pending"
                                      ? "●"
                                      : "○"}
                              </span>
                              <Badge
                                variant="outline"
                                className={cn(
                                  "text-[10px] shrink-0",
                                  getProviderBadgeClass(classified.provider),
                                )}
                              >
                                {getToolProviderLabel(classified.provider)}
                              </Badge>
                              <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                                {label}
                              </span>
                              {inlineArgs ? (
                                <span className="font-mono text-[10px] text-slate-400 truncate hidden md:inline">
                                  ({inlineArgs})
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px]">
                              {call.createdAt ? (
                                <span className="text-[10px] text-slate-400 hidden sm:inline">
                                  {formatTime(call.createdAt)}
                                </span>
                              ) : null}
                              <span className="text-slate-700 dark:text-slate-200 font-medium">
                                {formatInspectCallDurationLabel(call.status, call.elapsedMs)}
                              </span>
                              <span className="text-slate-400">{isExpanded ? "⌄" : "›"}</span>
                            </div>
                          </button>
                          {isExpanded && (
                            <div className="px-3 pb-2.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 text-[11px] font-mono space-y-1.5">
                              <div className="text-slate-400 text-[10px]">
                                原始工具: {call.skillId} / {call.actionId} · 状态:{" "}
                                {call.status === "ended"
                                  ? "ended（回合已结束，未返回明细）"
                                  : call.status}
                              </div>
                              <pre className="whitespace-pre-wrap break-all max-h-36 overflow-y-auto rounded bg-white/70 dark:bg-slate-950/70 p-2 text-slate-700 dark:text-slate-300">
                                {JSON.stringify(call.args ?? {}, null, 2)}
                              </pre>
                              {call.resultPreview ? (
                                <pre className="whitespace-pre-wrap break-all max-h-36 overflow-y-auto rounded bg-white/70 dark:bg-slate-950/70 p-2 text-slate-600 dark:text-slate-400">
                                  {call.resultPreview}
                                </pre>
                              ) : null}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Per-turn audit runs */}
              {inspection.auditRuns.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    轮次审计记录（{inspection.auditRuns.length} 轮）
                  </h4>
                  <div className="space-y-1.5">
                    {inspection.auditRuns.map((run, idx) => (
                      <div
                        key={run.runId || `${run.timestamp || "run"}_${idx}`}
                        className="rounded-lg border border-slate-200/80 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-[11px] flex-wrap"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px]",
                              run.status === "done"
                                ? "border-emerald-500/35 text-emerald-700 dark:text-emerald-300"
                                : "border-rose-500/35 text-rose-600 dark:text-rose-400",
                            )}
                          >
                            {run.status || "unknown"}
                          </Badge>
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            {run.model || "default"}
                            {run.effort ? ` · ${run.effort}` : ""}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            工具 {run.toolCallCount ?? 0} 次
                          </span>
                          {run.error ? (
                            <span className="text-rose-500 truncate max-w-xs">{run.error}</span>
                          ) : null}
                        </div>
                        <div className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                          {typeof run.durationSeconds === "number"
                            ? `整轮 ${formatDurationCompact(run.durationSeconds * 1000)}`
                            : ""}
                          {run.timestamp ? ` · ${formatTime(run.timestamp)}` : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
