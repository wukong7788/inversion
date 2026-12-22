import { useState } from "react";
import { Button } from "~/components/ui/button";
import type { OptionsStrategyData } from "~/types/agent";
import {
  OptionStrategyVisualCard,
  type OptionCardData,
  type OptionCardMetric,
} from "./option-strategy-visual-card";

interface OptionsStrategyCardProps {
  data: OptionsStrategyData;
  elapsedMs?: number;
  rawResult?: unknown;
  onOpenAudit?: () => void;
}

function buildStrategyCardData(data: OptionsStrategyData): OptionCardData {
  const isCandidate = data.status === "CANDIDATE";
  const isWatch = data.status === "WATCH";
  const strategyLabel = data.strategy.replace(/_/g, " ");
  const statusLabel = isCandidate
    ? `候选推荐：${data.symbol} ${strategyLabel}`
    : isWatch
      ? `重点观察：${data.symbol} ${strategyLabel}`
      : `规则受阻：${data.symbol} ${strategyLabel}`;

  const candidate = data.primary_candidate;
  const shortStrike = candidate?.short_leg?.strike;
  const longStrike = candidate?.long_leg?.strike;
  const legs =
    shortStrike != null && longStrike != null
      ? `Short $${shortStrike} Put / Long $${longStrike} Put`
      : shortStrike != null
        ? `Short $${shortStrike}`
        : longStrike != null
          ? `Long $${longStrike}`
          : strategyLabel;

  const qtySuffix = candidate?.quantity != null ? ` (${candidate.quantity} 组)` : "";
  const metrics: OptionCardMetric[] = [];
  if (candidate) {
    metrics.push({
      label: "净权利金收益",
      value: `+$${candidate.conservative_credit_usd || candidate.max_profit_usd || "—"}`,
      tone: "profit",
    });
    metrics.push({
      label: "保本股价",
      value: candidate.breakeven_at_expiry ? `$${candidate.breakeven_at_expiry}` : "—",
      tone: "neutral",
    });
    metrics.push({
      label: `最大下行风险${qtySuffix}`,
      value: candidate.max_loss_usd ? `-$${candidate.max_loss_usd}` : "—",
      tone: "loss",
    });
    metrics.push({
      label: `总收益上限${qtySuffix}`,
      value: candidate.max_profit_usd ? `$${candidate.max_profit_usd}` : "—",
      tone: "profit",
    });
  }

  const tags: string[] = [];
  if (data.data_mode) tags.push(data.data_mode);
  if (candidate?.budget_fraction != null) {
    const budgetPct = Number.parseFloat(candidate.budget_fraction) * 100;
    if (Number.isFinite(budgetPct)) {
      tags.push(`预算占比 ${budgetPct.toFixed(0)}%`);
    }
  }
  if (candidate?.buffer_fraction != null) {
    const bufferPct = Number.parseFloat(candidate.buffer_fraction) * 100;
    if (Number.isFinite(bufferPct)) {
      tags.push(`缓冲 ${bufferPct.toFixed(1)}%`);
    }
  }

  return {
    badge: statusLabel,
    grade: data.status,
    symbol: data.symbol,
    strategy: strategyLabel,
    expiry: candidate?.short_leg?.expiry || candidate?.long_leg?.expiry,
    legs,
    metrics: metrics.length > 0 ? metrics : undefined,
    tags: tags.length > 0 ? tags : undefined,
  };
}

export function OptionsStrategyCard({
  data,
  elapsedMs,
  rawResult,
  onOpenAudit,
}: OptionsStrategyCardProps) {
  const [showEvidence, setShowEvidence] = useState(false);
  const cardData = buildStrategyCardData(data);

  return (
    <OptionStrategyVisualCard
      data={cardData}
      className="max-w-[min(88%,56rem)] min-w-[340px]"
      actions={
        onOpenAudit ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onOpenAudit}
            className="h-7 px-2.5 text-xs font-medium border-cyan-500/40 hover:bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"
          >
            🔍 审计与复盘
          </Button>
        ) : null
      }
      footerExtra={
        <>
          {(data.matched_rules && data.matched_rules.length > 0) ||
          (data.why_not_other_structures && data.why_not_other_structures.length > 0) ||
          (data.next_checks && data.next_checks.length > 0) ? (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
              {data.matched_rules && data.matched_rules.length > 0 ? (
                <div className="flex items-start gap-1.5">
                  <span className="text-emerald-500 shrink-0 font-bold">✓</span>
                  <span className="leading-relaxed">匹配规则: {data.matched_rules.join("；")}</span>
                </div>
              ) : null}

              {data.why_not_other_structures && data.why_not_other_structures.length > 0 ? (
                <div className="flex items-start gap-1.5">
                  <span className="text-cyan-500 shrink-0 font-bold">ℹ</span>
                  <span className="leading-relaxed">
                    排他逻辑: {data.why_not_other_structures.join("；")}
                  </span>
                </div>
              ) : null}

              {data.next_checks && data.next_checks.length > 0 ? (
                <div className="flex items-start gap-1.5">
                  <span className="text-amber-500 shrink-0 font-bold">⚠</span>
                  <span className="leading-relaxed">复核提醒: {data.next_checks.join("；")}</span>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
            <span className="text-[11px] text-slate-400 font-mono">
              规则版本: {data.rules_version || "v2"} · 耗时 {elapsedMs || "—"}ms
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setShowEvidence(!showEvidence)}
              className="h-6 px-2 text-xs font-medium text-cyan-600 hover:underline dark:text-cyan-300"
            >
              {showEvidence ? "收起底稿" : "查看执行底稿 (Evidence JSON)"}
            </Button>
          </div>

          {showEvidence ? (
            <pre className="mt-2 whitespace-pre-wrap break-all bg-slate-100/70 dark:bg-slate-900/70 rounded-xl p-3 text-slate-700 dark:text-slate-200 max-h-72 overflow-y-auto text-[11px] font-mono">
              {typeof rawResult === "string" ? rawResult : JSON.stringify(rawResult, null, 2)}
            </pre>
          ) : null}
        </>
      }
    />
  );
}
