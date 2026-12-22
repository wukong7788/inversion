import { useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import type {
  EarningsSummaryView,
  HurdleStatus,
  HurdleTrajectoryView,
  SecVerificationStatus,
  ThesisContractView,
} from "./types";

function statusMeta(status: HurdleStatus): { label: string; dotClass: string; textClass: string } {
  if (status === "cleared") {
    return {
      label: "已攻克",
      dotClass: "bg-emerald-500",
      textClass: "text-emerald-700 dark:text-emerald-300",
    };
  }
  if (status === "in_progress") {
    return {
      label: "攻克中",
      dotClass: "bg-amber-500",
      textClass: "text-amber-700 dark:text-amber-300",
    };
  }
  return {
    label: "待攻克",
    dotClass: "bg-rose-500",
    textClass: "text-rose-700 dark:text-rose-300",
  };
}

function parseHurdleCell(rawNote: string): {
  dotClass: string;
  text: string;
} {
  const cleaned = rawNote.replace(/[🟩🟨🟧🟥]\s*/gu, "").trim();
  if (rawNote.includes("🟩")) {
    return { dotClass: "bg-emerald-500", text: cleaned || "-" };
  }
  if (rawNote.includes("🟨")) {
    return { dotClass: "bg-amber-500", text: cleaned || "-" };
  }
  if (rawNote.includes("🟧") || rawNote.includes("🟥")) {
    return { dotClass: "bg-rose-500", text: cleaned || "-" };
  }
  return { dotClass: "bg-slate-400", text: cleaned || "-" };
}

export function HurdleSwimlaneMatrix({
  thesis,
  summaries,
  hasVerifiedSecFacts,
  secVerificationStatus,
}: {
  thesis: ThesisContractView;
  summaries: EarningsSummaryView[];
  hasVerifiedSecFacts: boolean;
  secVerificationStatus?: SecVerificationStatus;
}) {
  const effectiveSecStatus: SecVerificationStatus =
    secVerificationStatus ?? (hasVerifiedSecFacts ? "verified" : "missing");
  const [selectedCell, setSelectedCell] = useState<{
    hurdle: HurdleTrajectoryView;
    quarter: string;
    note: string;
  } | null>(null);

  useEffect(() => {
    setSelectedCell(null);
  }, [thesis.symbol, thesis.fiscalPeriod, thesis.status]);

  const quarterKeys = Array.from(
    new Set(thesis.hurdleTrajectories.flatMap((h) => Object.keys(h.quarterlyProgress))),
  )
    .sort()
    .slice(-4);

  if (thesis.hurdleTrajectories.length === 0) {
    return null;
  }

  return (
    <section
      id="section-hurdles"
      className="scroll-mt-6 rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-sm overflow-hidden divide-y divide-slate-200/70 dark:divide-slate-800/70"
      style={{ borderColor: "var(--shell-border)" }}
    >
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            滚动 4 季拆弹热力泳道 (Hurdles Clearance Matrix)
          </h2>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            追踪核心质疑跨季收敛轨迹，点击任意季度单元格展开电话会原文指纹。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          {effectiveSecStatus === "verified" && <Badge variant="success">SEC 自动对账通过</Badge>}
          {effectiveSecStatus === "failed" && <Badge variant="danger">SEC 对账未通过</Badge>}
          {effectiveSecStatus === "extracted_unverified" && (
            <Badge variant="outline">已提取 GAAP 事实 · 待 SEC 对账</Badge>
          )}
        </div>
      </div>

      <div className="overflow-x-auto px-6">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr
              className="border-b text-slate-500 dark:text-slate-400"
              style={{ borderColor: "var(--shell-border)" }}
            >
              <th className="py-3 pr-3 text-left font-medium min-w-52">核心质疑 / 关卡</th>
              {quarterKeys.map((q) => (
                <th
                  key={q}
                  className="px-2 py-3 text-left font-mono tabular-nums font-medium min-w-36"
                >
                  {q}
                </th>
              ))}
              <th className="px-2 py-3 text-center font-medium w-24">状态</th>
              <th className="pl-3 py-3 text-left font-medium min-w-44">估值定调含义</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {thesis.hurdleTrajectories.map((ht) => {
              const sm = statusMeta(ht.finalStatus);
              return (
                <tr key={ht.challenge} className="align-top">
                  <td className="py-3 pr-3 font-medium text-slate-800 dark:text-slate-100 leading-snug">
                    {ht.challenge}
                  </td>
                  {quarterKeys.map((q) => {
                    const rawNote = ht.quarterlyProgress[q] ?? "-";
                    const parsed = parseHurdleCell(rawNote);
                    const isSel =
                      selectedCell?.hurdle.challenge === ht.challenge &&
                      selectedCell?.quarter === q;
                    return (
                      <td key={q} className="px-1.5 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedCell(
                              isSel ? null : { hurdle: ht, quarter: q, note: parsed.text },
                            )
                          }
                          className={cn(
                            "w-full text-left rounded-lg px-2.5 py-1.5 text-[11px] leading-snug transition-colors cursor-pointer flex items-start gap-2",
                            isSel
                              ? "bg-cyan-50/80 text-cyan-950 ring-1 ring-inset ring-cyan-500/50 dark:bg-cyan-950/35 dark:text-cyan-100"
                              : "text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/60",
                          )}
                        >
                          {parsed.text !== "-" && (
                            <span
                              className={cn(
                                "mt-1 inline-block size-1.5 rounded-full shrink-0",
                                parsed.dotClass,
                              )}
                            />
                          )}
                          <span className="min-w-0">{parsed.text}</span>
                        </button>
                      </td>
                    );
                  })}
                  <td className="px-2 py-3 text-center">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap",
                        sm.textClass,
                      )}
                    >
                      <span className={cn("inline-block size-1.5 rounded-full", sm.dotClass)} />
                      <span>{sm.label}</span>
                    </span>
                  </td>
                  <td className="pl-3 py-3 text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    {ht.marketImplication}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Evidence & Transcript Provenance Drawer (Flat Flush Strip) */}
      {selectedCell && (
        <div className="px-6 py-4 bg-slate-50/60 dark:bg-slate-900/40 text-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="font-mono tabular-nums text-[11px]">
                {selectedCell.quarter}
              </Badge>
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                {selectedCell.hurdle.challenge}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2.5 text-xs"
              onClick={() => setSelectedCell(null)}
            >
              关闭溯源
            </Button>
          </div>

          <p className="text-slate-700 dark:text-slate-200 leading-relaxed">
            <span className="font-semibold">当季拆弹进展：</span>
            {selectedCell.note}
          </p>

          {(() => {
            const matchedSummary = summaries.find((s) => s.fiscalPeriod === selectedCell.quarter);
            if (!matchedSummary) {
              return (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedCell.quarter} 暂无本地指纹化电话会摘要（`earnings/summaries`）。
                </p>
              );
            }
            return (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <Badge variant={matchedSummary.sha256Verified ? "success" : "warning"}>
                    {matchedSummary.sha256Verified
                      ? "quote_match_only · SHA256 已锚定"
                      : "待核验原文指纹"}
                  </Badge>
                  {matchedSummary.sourceSha256 && (
                    <span className="font-mono tabular-nums">
                      {matchedSummary.fiscalPeriod} · {matchedSummary.sourceSha256.slice(0, 12)}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 border-t border-slate-200/70 dark:border-slate-800/70">
                  {matchedSummary.claims.map((c, idx) => (
                    <div key={c.id ?? idx} className="py-2.5 space-y-1">
                      <div className="font-medium text-slate-800 dark:text-slate-100">
                        {c.summary}
                      </div>
                      <blockquote className="text-[11px] italic text-slate-500 dark:text-slate-400 border-l-2 border-cyan-500/60 pl-2.5">
                        “{c.quote}”
                      </blockquote>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </section>
  );
}
