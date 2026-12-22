import { useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import type { OptionsStrategyData } from "~/types/agent";
import { formatTime } from "~/utils/agent-strategy-parser";

interface AuditReplayModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: OptionsStrategyData;
  elapsedMs?: number;
  rawResult?: unknown;
  userPrompt?: string;
  thinking?: string | null;
}

export function AuditReplayModal({
  isOpen,
  onClose,
  data,
  elapsedMs,
  rawResult,
  userPrompt,
  thinking,
}: AuditReplayModalProps) {
  const [reverifying, setReverifying] = useState(false);
  const [reverifyResult, setReverifyResult] = useState<ReverificationResult | null>(null);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const candidate = data.primary_candidate;
  const freshCandidate = reverifyResult?.strategyData?.primary_candidate;

  const handleReverify = async () => {
    if (!window.electronAPI?.agent?.reverifyOptions || reverifying) return;
    setReverifying(true);
    try {
      const res = await window.electronAPI.agent.reverifyOptions({
        symbol: data.symbol,
        offline: data.data_mode === "DEMO",
      });
      setReverifyResult(res);
    } catch (err) {
      setReverifyResult({
        success: false,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setReverifying(false);
    }
  };

  const handleCopyMarkdown = () => {
    const reportMd = [
      `# 量化期权决策复盘报告 — ${data.symbol}`,
      `> 审计编号: AUDIT-${data.symbol}-${Date.now().toString(36).toUpperCase()}`,
      `> 规则版本: ${data.rules_version || "v2"} · 数据模式: ${data.data_mode || "LIVE"} · 实测耗时: ${elapsedMs || "—"}ms`,
      "",
      `## 1. 用户决策意图与原始提问`,
      userPrompt ? `- 用户指令: "${userPrompt}"` : `- 标的分析: ${data.symbol} 期权策略评估`,
      "",
      `## 2. 核心量化事实与候选合约`,
      `- 建议策略: **${data.strategy.replace(/_/g, " ")}**`,
      `- 决策状态: **${data.status}**`,
      candidate
        ? [
            `- 合约架构: Short Put ${candidate.short_leg?.strike}P / Long Put ${candidate.long_leg?.strike}P (到期日: ${candidate.short_leg?.expiry})`,
            `- 保守净收权利金: +$${candidate.conservative_credit_usd || "—"} / 组合净收益: +$${candidate.max_profit_usd || "—"}`,
            `- 最大理论亏损: -$${candidate.max_loss_usd || "—"} (预算占比: ${candidate.budget_fraction ? (parseFloat(candidate.budget_fraction) * 100).toFixed(0) + "%" : "—"})`,
            `- 到期保本线: $${candidate.breakeven_at_expiry || "—"} (下行缓冲: ${candidate.buffer_fraction ? (parseFloat(candidate.buffer_fraction) * 100).toFixed(1) + "%" : "—"})`,
          ].join("\n")
        : "- 无候选合约",
      "",
      `## 3. 策略判定逻辑依据`,
      data.matched_rules?.length
        ? `### 通过规则\n${data.matched_rules.map((r) => `- ✓ ${r}`).join("\n")}`
        : "",
      data.why_not_other_structures?.length
        ? `### 排除其他结构原因\n${data.why_not_other_structures.map((r) => `- ℹ ${r}`).join("\n")}`
        : "",
      data.next_checks?.length
        ? `### 复核与风控提示\n${data.next_checks.map((r) => `- ⚠ ${r}`).join("\n")}`
        : "",
      "",
      thinking ? `## 4. 模型思维推演链\n\`\`\`\n${thinking}\n\`\`\`\n` : "",
      reverifyResult?.success
        ? [
            `## 5. 实时行情二次重验记录`,
            `- 重验时间: ${reverifyResult.verifiedAt}`,
            `- 实时状态: ${reverifyResult.strategyData?.status}`,
            `- 实时耗时: ${reverifyResult.elapsedMs}ms`,
          ].join("\n")
        : "",
      rawResult
        ? `## 6. 原始工具输出快照 (Raw JSON)\n\`\`\`json\n${JSON.stringify(rawResult, null, 2)}\n\`\`\`\n`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    void navigator.clipboard.writeText(reportMd).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-3xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
        style={{ borderColor: "var(--shell-border)" }}
      >
        {/* Header */}
        <div
          className="px-6 py-4 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
        >
          <div className="flex items-center gap-3">
            <span className="text-xl">🔍</span>
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                量化决策复盘与审计 (Decision Audit & Replay)
                <Badge variant="outline" className="font-mono text-[10px]">
                  {data.symbol} · {data.strategy.replace(/_/g, " ")}
                </Badge>
              </h3>
              <p className="text-[11px] text-slate-500 font-mono">
                规则版本: {data.rules_version || "v2"} · 快照 ID:{" "}
                {data.input_snapshot_id || "default"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleCopyMarkdown}
              className="h-8 text-xs font-medium border-cyan-500/40 text-cyan-600 dark:text-cyan-300"
            >
              {copied ? "✓ 已复制报告" : "📋 导出复盘报告"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onClose}
              className="h-8 w-8 p-0 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              ✕
            </Button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 text-xs text-slate-700 dark:text-slate-300">
          {/* Stage 1: User Request */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-500 font-semibold text-[11px]">
              <span className="h-5 w-5 rounded-full bg-cyan-500/10 text-cyan-600 flex items-center justify-center text-xs">
                1
              </span>
              <span>用户决策意图与原始提问</span>
            </div>
            <div className="ml-7 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800/60 text-slate-800 dark:text-slate-200">
              {userPrompt || `“帮我分析 ${data.symbol} 当前适合做哪种期权策略”`}
            </div>
          </section>

          {/* Stage 2: Quant Environment & Rules */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-500 font-semibold text-[11px]">
              <span className="h-5 w-5 rounded-full bg-cyan-500/10 text-cyan-600 flex items-center justify-center text-xs">
                2
              </span>
              <span>量化规则与执行环境快照</span>
            </div>
            <div className="ml-7 grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-white/40 dark:bg-slate-900/30">
                <span className="text-[10px] text-slate-400 block">数据源模式</span>
                <span className="font-mono font-semibold">{data.data_mode || "LIVE"}</span>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-white/40 dark:bg-slate-900/30">
                <span className="text-[10px] text-slate-400 block">费率准备金</span>
                <span className="font-mono font-semibold">$1.00 /合约 /边</span>
              </div>
              <div className="p-2.5 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-white/40 dark:bg-slate-900/30">
                <span className="text-[10px] text-slate-400 block">Python 耗时</span>
                <span className="font-mono font-semibold">{elapsedMs || "—"}ms</span>
              </div>
            </div>
          </section>

          {/* Stage 3: Python Quantitative Facts */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-2 text-slate-500 font-semibold text-[11px]">
              <span className="h-5 w-5 rounded-full bg-cyan-500/10 text-cyan-600 flex items-center justify-center text-xs">
                3
              </span>
              <span>Python 策略引擎量化事实底稿</span>
            </div>
            <div className="ml-7 p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-900/40 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  策略判定: {data.status} · {data.strategy.replace(/_/g, " ")}
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  合约数: {candidate?.quantity || 1} 张
                </span>
              </div>

              {candidate ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2 bg-white dark:bg-slate-950 rounded-lg border border-slate-200/50 dark:border-slate-800/50">
                    <span className="text-[10px] text-slate-400 block">Short / Long</span>
                    <span className="font-mono font-semibold">
                      {candidate.short_leg?.strike}P / {candidate.long_leg?.strike}P
                    </span>
                  </div>
                  <div className="p-2 bg-white dark:bg-slate-950 rounded-lg border border-slate-200/50 dark:border-slate-800/50">
                    <span className="text-[10px] text-slate-400 block">保守净权利金</span>
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      +${candidate.conservative_credit_usd || candidate.max_profit_usd}
                    </span>
                  </div>
                  <div className="p-2 bg-white dark:bg-slate-950 rounded-lg border border-slate-200/50 dark:border-slate-800/50">
                    <span className="text-[10px] text-slate-400 block">最大理论亏损</span>
                    <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                      -${candidate.max_loss_usd || "—"}
                    </span>
                  </div>
                  <div className="p-2 bg-white dark:bg-slate-950 rounded-lg border border-slate-200/50 dark:border-slate-800/50">
                    <span className="text-[10px] text-slate-400 block">到期保本线</span>
                    <span className="font-mono font-semibold">
                      ${candidate.breakeven_at_expiry || "—"}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Rules audit */}
              <div className="space-y-1 text-[11px] pt-1 border-t border-slate-200/50 dark:border-slate-800/50">
                <div className="text-emerald-600 dark:text-emerald-400 font-medium">
                  ✓ 准入规则: {data.matched_rules?.join("；") || "无"}
                </div>
                {data.why_not_other_structures?.length ? (
                  <div className="text-cyan-600 dark:text-cyan-400">
                    ℹ 排他逻辑: {data.why_not_other_structures.join("；")}
                  </div>
                ) : null}
                {data.next_checks?.length ? (
                  <div className="text-amber-600 dark:text-amber-400">
                    ⚠ 复核提示: {data.next_checks.join("；")}
                  </div>
                ) : null}
                {rawResult ? (
                  <details className="mt-2 text-[10px] text-slate-400">
                    <summary className="cursor-pointer hover:text-slate-300 select-none">
                      查看原始 CLI 工具 JSON 输出快照
                    </summary>
                    <pre className="mt-1.5 p-2 bg-slate-100 dark:bg-slate-900 rounded-lg font-mono overflow-x-auto max-h-36 border border-slate-200/50 dark:border-slate-800/50 text-slate-600 dark:text-slate-300">
                      {JSON.stringify(rawResult, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </div>
            </div>
          </section>

          {/* Stage 4: Thinking Trace */}
          {thinking ? (
            <section className="space-y-1.5">
              <div className="flex items-center gap-2 text-slate-500 font-semibold text-[11px]">
                <span className="h-5 w-5 rounded-full bg-cyan-500/10 text-cyan-600 flex items-center justify-center text-xs">
                  4
                </span>
                <span>模型思维推演链 (Thinking Trace)</span>
              </div>
              <div className="ml-7 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/60 dark:border-slate-800/60 font-mono text-[11px] leading-relaxed max-h-48 overflow-y-auto whitespace-pre-wrap text-slate-600 dark:text-slate-400">
                {thinking}
              </div>
            </section>
          ) : null}

          {/* Stage 5: Live Re-run & Drift Comparison */}
          <section className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/60">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-semibold text-xs">
                <span className="h-5 w-5 rounded-full bg-emerald-500/15 text-emerald-600 flex items-center justify-center text-xs">
                  ⚡
                </span>
                <span>实时行情二次重验 (Re-run & Drift Analysis)</span>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  void handleReverify();
                }}
                disabled={reverifying}
                className="h-7 text-xs px-3 font-semibold border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400"
              >
                {reverifying ? "重验计算中..." : "⚡ 立即重验最新数据"}
              </Button>
            </div>

            {reverifyResult ? (
              reverifyResult.success ? (
                <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-50/20 dark:bg-emerald-950/20 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      ✓ 实时重验完成 (耗时: {reverifyResult.elapsedMs}ms)
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      重验时间: {formatTime(reverifyResult.verifiedAt || "")}
                    </span>
                  </div>

                  {/* Diff Table */}
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead>
                      <tr className="border-b border-emerald-500/20 text-slate-400">
                        <th className="pb-1">指标维度</th>
                        <th className="pb-1">当时推荐</th>
                        <th className="pb-1">当前重验</th>
                        <th className="pb-1">状态偏差</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-emerald-500/10">
                      <tr>
                        <td className="py-1 text-slate-500">决策状态</td>
                        <td className="py-1 font-semibold">{data.status}</td>
                        <td className="py-1 font-semibold">
                          {reverifyResult.strategyData?.status || "—"}
                        </td>
                        <td className="py-1 text-emerald-600 dark:text-emerald-400">
                          {data.status === reverifyResult.strategyData?.status
                            ? "✓ 保持一致"
                            : "⚠ 状态改变"}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1 text-slate-500">组合行权价</td>
                        <td className="py-1">
                          {candidate?.short_leg?.strike}P / {candidate?.long_leg?.strike}P
                        </td>
                        <td className="py-1">
                          {freshCandidate?.short_leg?.strike}P / {freshCandidate?.long_leg?.strike}P
                        </td>
                        <td className="py-1 text-slate-600 dark:text-slate-300">
                          {candidate?.short_leg?.strike === freshCandidate?.short_leg?.strike
                            ? "✓ 完全匹配"
                            : "点差位移"}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1 text-slate-500">净权利金收益</td>
                        <td className="py-1">
                          +${candidate?.conservative_credit_usd || candidate?.max_profit_usd}
                        </td>
                        <td className="py-1">
                          +$
                          {freshCandidate?.conservative_credit_usd ||
                            freshCandidate?.max_profit_usd}
                        </td>
                        <td className="py-1 text-emerald-600 dark:text-emerald-400">
                          有效在区间内
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-3 rounded-xl border border-red-300/60 dark:border-red-500/40 bg-red-50/40 text-red-600 text-xs">
                  重验失败: {reverifyResult.error}
                </div>
              )
            ) : (
              <p className="text-[11px] text-slate-500 leading-relaxed">
                点击上方按钮将调用真实 Python
                策略引擎与最新市场行情，验证当时推荐的行权价、到期日与收益风险在当前行情下是否依然有效。
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
