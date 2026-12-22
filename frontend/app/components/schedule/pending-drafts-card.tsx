import { useEffect, useMemo, useState } from "react";
import { Link, useFetcher } from "react-router";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { cn } from "~/lib/utils";
import type { BatchPromoteResult, PendingGraphDraftItem } from "~/utils/graph-draft.server";
import { formatCompactTime } from "./constants";

type ConfirmTarget =
  | { kind: "batch"; symbols: string[] }
  | { kind: "single_promote"; item: PendingGraphDraftItem }
  | { kind: "single_discard"; item: PendingGraphDraftItem };

type DraftActionResponse = Partial<BatchPromoteResult> & {
  ok?: boolean;
  symbol?: string;
  promotedPeriod?: string;
  error?: string;
};

export function PendingDraftsCard({
  pendingDrafts,
  onMutated,
}: {
  pendingDrafts: PendingGraphDraftItem[];
  onMutated: () => void;
}) {
  const fetcher = useFetcher<DraftActionResponse>();
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  const promotableSymbols = useMemo(
    () => pendingDrafts.filter((d) => d.canPromote).map((d) => d.symbol),
    [pendingDrafts],
  );

  useEffect(() => {
    const validSet = new Set(promotableSymbols);
    setSelected((prev) => prev.filter((s) => validSet.has(s)));
  }, [promotableSymbols]);

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    const data = fetcher.data;
    if (Array.isArray(data.promoted) || Array.isArray(data.failed)) {
      const okList = data.promoted ?? [];
      const failList = data.failed ?? [];
      if (okList.length > 0 && failList.length === 0) {
        setFeedback({
          tone: "success",
          text: `已批量批准发布 ${okList.length} 份草稿（${okList
            .map((x) => `${x.symbol} ${x.promotedPeriod ?? ""}`.trim())
            .join(", ")}）。`,
        });
        setSelected([]);
        onMutated();
      } else if (okList.length > 0 && failList.length > 0) {
        setFeedback({
          tone: "warning",
          text: `部分发布成功：成功 ${okList.map((x) => x.symbol).join(", ")}；失败 ${failList
            .map((f) => `${f.symbol} (${f.error})`)
            .join("; ")}`,
        });
        setSelected(failList.map((f) => f.symbol));
        onMutated();
      } else {
        setFeedback({
          tone: "error",
          text:
            data.error ||
            failList.map((f) => `${f.symbol}: ${f.error}`).join("; ") ||
            "批量发布失败",
        });
      }
      return;
    }

    if (data.ok) {
      setFeedback({
        tone: "success",
        text: data.promotedPeriod
          ? `已批准发布 ${data.symbol} (${data.promotedPeriod})。`
          : `已放弃 ${data.symbol} 待审草稿。`,
      });
      onMutated();
    } else if (data.error) {
      setFeedback({ tone: "error", text: data.error });
    }
  }, [fetcher.data, fetcher.state, onMutated]);

  const busy = fetcher.state !== "idle";
  const allPromotableSelected =
    promotableSymbols.length > 0 && promotableSymbols.every((s) => selected.includes(s));

  function toggleAllPromotable() {
    if (allPromotableSelected) {
      setSelected([]);
    } else {
      setSelected(promotableSymbols);
    }
  }

  function toggleSymbol(symbol: string) {
    setSelected((prev) =>
      prev.includes(symbol) ? prev.filter((s) => s !== symbol) : [...prev, symbol],
    );
  }

  function executeConfirm() {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);
    setFeedback(null);

    if (target.kind === "batch") {
      const form = new FormData();
      form.set("intent", "batch_promote");
      for (const sym of target.symbols) {
        form.append("symbols", sym);
      }
      void fetcher.submit(form, { method: "post", action: "/api/graph-draft" });
      return;
    }

    void fetcher.submit(
      {
        intent: target.kind === "single_promote" ? "promote" : "discard",
        symbol: target.item.symbol,
      },
      { method: "post", action: "/api/graph-draft" },
    );
  }

  return (
    <section
      className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
      style={{ borderColor: "var(--shell-border)" }}
    >
      {/* Header strip */}
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {pendingDrafts.length > 0 ? (
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <Checkbox
                checked={allPromotableSelected}
                disabled={promotableSymbols.length === 0 || busy}
                onChange={toggleAllPromotable}
              />
              <span>全选可发布 ({promotableSymbols.length})</span>
            </label>
          ) : (
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              待批准发布草稿
            </span>
          )}
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {pendingDrafts.length > 0
              ? `共 ${pendingDrafts.length} 份待审 · 旧版本自动归档至 history.json`
              : "推演草稿集中审阅与批量晋升"}
          </span>
        </div>

        {pendingDrafts.length > 0 && (
          <Button
            type="button"
            size="sm"
            disabled={selected.length === 0 || busy}
            onClick={() => setConfirmTarget({ kind: "batch", symbols: [...selected] })}
          >
            {busy
              ? "处理中..."
              : `批量批准发布${selected.length > 0 ? ` (${selected.length})` : ""}`}
          </Button>
        )}
      </div>

      {/* Feedback strip */}
      {feedback && (
        <div
          className={cn(
            "px-6 py-3 text-xs",
            feedback.tone === "success" &&
              "bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
            feedback.tone === "warning" && "bg-amber-500/10 text-amber-800 dark:text-amber-200",
            feedback.tone === "error" && "bg-rose-500/10 text-rose-700 dark:text-rose-300",
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* Explicit inline confirmation strip */}
      {confirmTarget && (
        <div className="px-6 py-3.5 bg-amber-50/75 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-slate-800 dark:text-slate-100 leading-relaxed">
            {confirmTarget.kind === "batch"
              ? `确认批量将 ${confirmTarget.symbols.join(", ")} 共 ${confirmTarget.symbols.length} 份草稿晋升为正式已发布图谱？旧季度快照保留在 history.json，draft.json 将被清理。`
              : confirmTarget.kind === "single_promote"
                ? `确认将 ${confirmTarget.item.symbol} (${confirmTarget.item.fiscalPeriod}) 草稿晋升为正式已发布图谱？旧季度快照仍保留在 history.json 中。`
                : `确认永久放弃并删除 ${confirmTarget.item.symbol} (${confirmTarget.item.fiscalPeriod}) 的待审草稿？此操作不可撤销，已发布版本不受影响。`}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant={confirmTarget.kind === "single_discard" ? "outline" : "default"}
              disabled={busy}
              onClick={executeConfirm}
              className={cn(
                "h-7 px-3 text-xs",
                confirmTarget.kind === "single_discard" &&
                  "border-rose-500/60 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300",
              )}
            >
              确认执行
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmTarget(null)}
              className="h-7 px-2.5 text-xs"
            >
              取消
            </Button>
          </div>
        </div>
      )}

      {/* Empty state or draft rows */}
      {pendingDrafts.length === 0 ? (
        <div className="px-6 py-14 text-center space-y-1.5">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            当前没有待批准发布的草稿
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            在「执行与记录」触发逻辑推演后，新生成的 draft.json 会汇总在此等待审阅。
          </p>
        </div>
      ) : (
        pendingDrafts.map((item) => {
          const checked = selected.includes(item.symbol);
          const metaParts: string[] = [
            item.diff?.hasPublished
              ? `对比 ${item.diff.publishedPeriod} → ${item.diff.draftPeriod}`
              : `首次草稿 ${item.fiscalPeriod}`,
          ];
          if (
            item.diff?.impliedCagrDeltaPct !== null &&
            item.diff?.impliedCagrDeltaPct !== undefined
          ) {
            metaParts.push(
              `CAGR Δ ${item.diff.impliedCagrDeltaPct >= 0 ? "+" : ""}${item.diff.impliedCagrDeltaPct}%`,
            );
          }
          if (item.diff && item.diff.hurdleTransitions.length > 0) {
            metaParts.push(`${item.diff.hurdleTransitions.length} 项关卡跃迁`);
          }
          if (item.hasLogicChainDraft) {
            metaParts.push("含逻辑链草稿");
          }
          if (item.compiledAtUtc) {
            metaParts.push(formatCompactTime(item.compiledAtUtc));
          }

          return (
            <div
              key={item.symbol}
              className={cn(
                "px-6 py-4 flex flex-wrap items-start justify-between gap-4 transition-colors",
                checked && "bg-cyan-50/45 dark:bg-cyan-950/20",
              )}
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="pt-0.5">
                  <Checkbox
                    aria-label={`选择 ${item.symbol} 草稿`}
                    checked={checked}
                    disabled={!item.canPromote || busy}
                    title={item.validationError ?? undefined}
                    onChange={() => toggleSymbol(item.symbol)}
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-50">
                      {item.symbol}
                    </span>
                    {item.companyName !== item.symbol && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {item.companyName}
                      </span>
                    )}
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {item.fiscalPeriod}
                    </span>
                    {item.compositeTier && (
                      <Badge variant="default" className="text-[11px]">
                        {item.badge}
                      </Badge>
                    )}
                    {item.variantStatus && (
                      <Badge
                        variant={item.variantStatus === "edge" ? "success" : "secondary"}
                        className="font-mono text-[10px]"
                      >
                        {item.variantStatus === "edge" ? "EDGE" : "NO_EDGE"}
                      </Badge>
                    )}
                  </div>

                  {item.oneLiner && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {item.oneLiner}
                    </p>
                  )}

                  <div className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                    {metaParts.join(" · ")}
                  </div>

                  {!item.canPromote && item.validationError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">
                      校验未通过：{item.validationError}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={`/graph?mode=canvas&symbol=${encodeURIComponent(item.symbol)}&version=draft`}
                  state={{ from: "/schedule", fromLabel: "Schedule" }}
                  className="inline-flex h-7 items-center rounded-lg border px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/60"
                  style={{ borderColor: "var(--shell-border)" }}
                >
                  预览
                </Link>
                <Button
                  type="button"
                  size="sm"
                  disabled={!item.canPromote || busy}
                  onClick={() => setConfirmTarget({ kind: "single_promote", item })}
                  className="h-7 px-2.5 text-xs"
                >
                  发布
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmTarget({ kind: "single_discard", item })}
                  className="h-7 px-2 text-xs text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-300"
                >
                  放弃
                </Button>
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
