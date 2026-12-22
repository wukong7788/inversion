import { useMemo } from "react";
import {
  OptionStrategyVisualCard,
  parseOptionCardPayload,
} from "~/components/agent/option-strategy-visual-card";
import { cn } from "~/lib/utils";
import { parseMarkdownBlocks } from "./block-parser";
import { renderInline } from "./inline-renderer";
import { parseMathFormula } from "./math-parser";
import { extractOptionCardFromMarkdownListItem } from "./option-card-extractor";
import type { MarkdownAlertType, MarkdownBlock, MarkdownListItem, PreviewTarget } from "./types";

const ALERT_CONFIG: Record<
  MarkdownAlertType,
  { icon: string; border: string; bg: string; text: string; badge: string }
> = {
  IMPORTANT: {
    icon: "⚡",
    border: "border-cyan-400/50 dark:border-cyan-500/40",
    bg: "bg-cyan-50/60 dark:bg-cyan-950/20",
    text: "text-cyan-900 dark:text-cyan-200",
    badge: "bg-cyan-500/20 text-cyan-700 dark:text-cyan-300",
  },
  NOTE: {
    icon: "ℹ️",
    border: "border-blue-400/50 dark:border-blue-500/40",
    bg: "bg-blue-50/60 dark:bg-blue-950/20",
    text: "text-blue-900 dark:text-blue-200",
    badge: "bg-blue-500/20 text-blue-700 dark:text-blue-300",
  },
  WARNING: {
    icon: "⚠️",
    border: "border-amber-400/50 dark:border-amber-500/40",
    bg: "bg-amber-50/60 dark:bg-amber-950/20",
    text: "text-amber-900 dark:text-amber-200",
    badge: "bg-amber-500/20 text-amber-700 dark:text-amber-300",
  },
  TIP: {
    icon: "💡",
    border: "border-emerald-400/50 dark:border-emerald-500/40",
    bg: "bg-emerald-50/60 dark:bg-emerald-950/20",
    text: "text-emerald-900 dark:text-emerald-200",
    badge: "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300",
  },
  CAUTION: {
    icon: "🚨",
    border: "border-rose-400/50 dark:border-rose-500/40",
    bg: "bg-rose-50/60 dark:bg-rose-950/20",
    text: "text-rose-900 dark:text-rose-200",
    badge: "bg-rose-500/20 text-rose-700 dark:text-rose-300",
  },
};

function renderSublist(
  list: NonNullable<MarkdownListItem["sublists"]>[number],
  index: number,
  subListStyleClass: "list-disc" | "list-circle",
  onPreviewLink?: (target: PreviewTarget) => void,
  collapsedStructureIdx?: number,
) {
  if (list.ordered) {
    return (
      <ol
        key={index}
        start={list.start === 1 ? undefined : list.start}
        className="list-decimal list-outside pl-5 space-y-2 my-2 text-[14px] leading-[1.7] text-slate-700 dark:text-slate-200"
      >
        {renderListItems(list.items, "list-disc", onPreviewLink)}
      </ol>
    );
  }
  const itemsToRender =
    collapsedStructureIdx != null
      ? list.items.filter((_, idx) => idx !== collapsedStructureIdx)
      : list.items;
  if (itemsToRender.length === 0) return null;
  return (
    <ul
      key={index}
      className={cn(
        subListStyleClass,
        "list-outside pl-5 space-y-1.5 my-2 text-[14px] leading-[1.7] text-slate-700 dark:text-slate-300",
      )}
    >
      {renderListItems(itemsToRender, "list-circle", onPreviewLink)}
    </ul>
  );
}

function renderListItems(
  items: (string | MarkdownListItem)[],
  subListStyleClass: "list-disc" | "list-circle",
  onPreviewLink?: (target: PreviewTarget) => void,
) {
  return items.map((rawItem, itemIdx) => {
    const item = typeof rawItem === "string" ? { text: rawItem } : rawItem;
    const extractedOption = extractOptionCardFromMarkdownListItem(item);
    const collapsedSubItem =
      extractedOption && item.sublists
        ? item.sublists[extractedOption.structureSublistIndex]?.items[
            extractedOption.structureItemIndex
          ]
        : null;

    return (
      <li key={itemIdx} className="pl-1.5 leading-[1.75]">
        <div>{renderInline(item.text, onPreviewLink)}</div>
        {item.sublists?.map((list, index) =>
          renderSublist(
            list,
            index,
            subListStyleClass,
            onPreviewLink,
            extractedOption && extractedOption.structureSublistIndex === index
              ? extractedOption.structureItemIndex
              : undefined,
          ),
        )}
        {extractedOption ? (
          <div className="my-2">
            <OptionStrategyVisualCard data={extractedOption.card} className="my-2" />
            {collapsedSubItem ? (
              <details className="rounded-xl border border-slate-200/70 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/30 px-3.5 py-2 text-xs text-slate-600 dark:text-slate-300">
                <summary className="cursor-pointer select-none font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100">
                  查看原始参数与执行明细
                </summary>
                <div className="mt-2">
                  <div className="font-medium text-slate-700 dark:text-slate-200">
                    {renderInline(collapsedSubItem.text, onPreviewLink)}
                  </div>
                  {collapsedSubItem.sublists?.map((sub, sIdx) =>
                    renderSublist(sub, sIdx, "list-circle", onPreviewLink),
                  )}
                </div>
              </details>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  });
}

/**
 * Render parsed Markdown block nodes into styled React elements.
 */
export function MarkdownBlockRenderer({
  blocks,
  onPreviewLink,
}: {
  blocks: MarkdownBlock[];
  onPreviewLink?: (target: PreviewTarget) => void;
}) {
  return (
    <>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "heading": {
            if (block.level === 1) {
              return (
                <div
                  key={idx}
                  className="pb-3 pt-2 border-b border-slate-200/80 dark:border-slate-800/80"
                >
                  <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-2xl">
                    {renderInline(block.text, onPreviewLink)}
                  </h1>
                </div>
              );
            }
            if (block.level === 2) {
              return (
                <h2
                  key={idx}
                  className="pt-5 pb-1.5 text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2 border-b border-slate-200/60 dark:border-slate-800/60"
                >
                  <span className="h-4 w-1 rounded-full bg-cyan-500" />
                  {renderInline(block.text, onPreviewLink)}
                </h2>
              );
            }
            if (block.level === 3) {
              return (
                <h3
                  key={idx}
                  className="pt-3.5 pb-0.5 text-[15px] font-semibold tracking-wide text-slate-900 dark:text-slate-100"
                >
                  {renderInline(block.text, onPreviewLink)}
                </h3>
              );
            }
            return (
              <h4
                key={idx}
                className="pt-2.5 text-[13px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400"
              >
                {renderInline(block.text, onPreviewLink)}
              </h4>
            );
          }

          case "hr":
            return <hr key={idx} className="my-6 border-slate-200/80 dark:border-slate-800/80" />;

          case "paragraph":
            return (
              <p key={idx} className="leading-[1.75]">
                {renderInline(block.text, onPreviewLink)}
              </p>
            );

          case "alert": {
            const cfg = ALERT_CONFIG[block.alertType];
            return (
              <div
                key={idx}
                className={cn("rounded-xl border p-4 shadow-xs my-4", cfg.border, cfg.bg, cfg.text)}
              >
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-base">{cfg.icon}</span>
                  <span
                    className={cn(
                      "rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider",
                      cfg.badge,
                    )}
                  >
                    {block.alertType}
                  </span>
                </div>
                <div className="space-y-1.5 pl-6 text-xs leading-relaxed">
                  {block.lines.map((l, lIdx) => (
                    <div key={lIdx}>{renderInline(l, onPreviewLink)}</div>
                  ))}
                </div>
              </div>
            );
          }

          case "blockquote":
            return (
              <blockquote
                key={idx}
                className="border-l-4 border-cyan-500/60 bg-slate-50/70 px-4 py-3 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300 rounded-r-lg my-3.5 text-sm leading-[1.75] space-y-1.5"
              >
                {block.lines.map((l, lIdx) => {
                  const headingMatch = l.match(/^(#{1,6})\s+(.*)$/);
                  if (headingMatch) {
                    const level = headingMatch[1].length;
                    const hText = headingMatch[2];
                    return (
                      <div
                        key={lIdx}
                        className={cn(
                          "font-bold not-italic text-slate-900 dark:text-slate-100 mt-1 mb-1.5",
                          level <= 2 ? "text-sm" : "text-xs font-semibold",
                        )}
                      >
                        {renderInline(hText, onPreviewLink)}
                      </div>
                    );
                  }
                  if (!l.trim()) {
                    return <div key={lIdx} className="h-1.5" />;
                  }
                  return <div key={lIdx}>{renderInline(l, onPreviewLink)}</div>;
                })}
              </blockquote>
            );

          case "code": {
            const normalizedLang = block.lang.trim().toLowerCase();
            if (normalizedLang === "option-card" || normalizedLang === "option-cards") {
              const cards = parseOptionCardPayload(block.code);
              if (cards) {
                return (
                  <div key={idx} className="space-y-3 my-3">
                    {cards.map((card, cardIdx) => (
                      <OptionStrategyVisualCard
                        key={`${card.symbol}-${cardIdx}`}
                        data={card}
                        className="my-0"
                      />
                    ))}
                  </div>
                );
              }
              if (block.closed === false) {
                return (
                  <div
                    key={idx}
                    className="my-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-950/60 p-5 text-xs text-slate-400 animate-pulse"
                  >
                    正在生成期权策略卡片...
                  </div>
                );
              }
            }

            return (
              <div
                key={idx}
                className="rounded-xl border border-slate-200/80 bg-slate-900 dark:border-slate-800 p-4 my-4 overflow-x-auto shadow-inner"
              >
                {block.lang && (
                  <div className="mb-2 text-[10px] font-mono uppercase tracking-widest text-slate-400">
                    {block.lang}
                  </div>
                )}
                <pre className="font-mono text-xs text-slate-100 leading-relaxed">
                  <code>{block.code}</code>
                </pre>
              </div>
            );
          }

          case "blockMath":
            return (
              <div
                key={idx}
                className="my-5 flex items-center justify-center p-4 rounded-xl border border-cyan-200/80 bg-cyan-50/40 dark:border-cyan-500/30 dark:bg-cyan-950/20 overflow-x-auto shadow-xs"
              >
                <div className="flex items-center gap-1 text-sm font-mono text-slate-900 dark:text-slate-100">
                  {parseMathFormula(block.math)}
                </div>
              </div>
            );

          case "table": {
            const colCount = block.headers.length;
            const isUltraWide = colCount >= 10;
            const isWide = colCount >= 6;

            return (
              <div
                key={idx}
                className="my-4 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 shadow-xs"
              >
                <table
                  className={cn(
                    "w-full border-collapse text-left",
                    isUltraWide
                      ? "text-[11px] leading-tight"
                      : isWide
                        ? "text-xs leading-snug"
                        : "text-xs leading-normal",
                  )}
                >
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/90 dark:border-slate-800 dark:bg-slate-900/90 text-slate-700 dark:text-slate-300">
                      {block.headers.map((h, hIdx) => {
                        const align = block.aligns[hIdx] || "left";
                        const hasBr = /<br\s*\/?>/i.test(h);
                        return (
                          <th
                            key={hIdx}
                            className={cn(
                              isUltraWide
                                ? "px-1.5 py-1.5 font-semibold tracking-tight"
                                : isWide
                                  ? "px-2 py-1.5 font-semibold tracking-tight"
                                  : "px-2.5 py-2 font-semibold",
                              hasBr ? "whitespace-normal" : "whitespace-nowrap",
                              "text-slate-700 dark:text-slate-300",
                              align === "center" && "text-center",
                              align === "right" && "text-right",
                            )}
                          >
                            {renderInline(h, onPreviewLink)}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                    {block.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className={cn(
                          "transition-colors hover:bg-cyan-50/30 dark:hover:bg-cyan-950/20",
                          rIdx % 2 === 1 && "bg-slate-50/30 dark:bg-slate-950/20",
                        )}
                      >
                        {row.map((cell, cIdx) => {
                          const align = block.aligns[cIdx] || "left";
                          const hasBr = /<br\s*\/?>/i.test(cell);
                          const isLongText =
                            cell.length > 35 || (cell.includes("；") && cell.length > 20) || hasBr;
                          return (
                            <td
                              key={cIdx}
                              className={cn(
                                isUltraWide
                                  ? "px-1.5 py-1 text-[11px] leading-snug"
                                  : isWide
                                    ? "px-2 py-1.5 text-xs leading-snug"
                                    : "px-2.5 py-1.5 text-xs leading-normal",
                                isLongText
                                  ? "whitespace-normal break-words min-w-[140px] max-w-[420px]"
                                  : "whitespace-nowrap",
                                "text-slate-700 dark:text-slate-300",
                                align === "center" && "text-center",
                                align === "right" &&
                                  "text-right font-mono tabular-nums tracking-tighter",
                              )}
                            >
                              {renderInline(cell, onPreviewLink)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }

          case "list": {
            const startAttr = block.start === 1 ? undefined : block.start;
            return block.ordered ? (
              <ol
                key={idx}
                start={startAttr}
                className="list-decimal list-outside pl-5 space-y-2.5 my-3 text-sm leading-[1.75]"
              >
                {renderListItems(block.items, "list-disc", onPreviewLink)}
              </ol>
            ) : (
              <ul
                key={idx}
                className="list-disc list-outside pl-5 space-y-2.5 my-3 text-sm leading-[1.75]"
              >
                {renderListItems(block.items, "list-circle", onPreviewLink)}
              </ul>
            );
          }

          default:
            return null;
        }
      })}
    </>
  );
}

/**
 * Lightweight embedded Markdown renderer sharing the project's parser and block
 * components without the full-page document toolbar.
 */
export function MarkdownBody({ content, className }: { content: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  return (
    <div
      className={cn(
        "space-y-3.5 text-[15px] leading-[1.75] text-slate-800 dark:text-slate-100 [&>ol]:text-[15px] [&>ul]:text-[15px] [&>*:first-child]:mt-0 [&>*:first-child]:pt-0",
        className,
      )}
    >
      <MarkdownBlockRenderer blocks={blocks} />
    </div>
  );
}
