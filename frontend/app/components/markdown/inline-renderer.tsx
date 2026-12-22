import React from "react";
import { cn } from "~/lib/utils";
import { detectLinkFileType, resolveSafeHref } from "~/utils/link-type";
import { matchInlineMathToken, parseMathFormula } from "./math-parser";
import type { PreviewTarget } from "./types";

function matchMarkdownLinkToken(
  text: string,
): { fullMatch: string; label: string; href: string } | null {
  if (!text.startsWith("[")) return null;
  const openUrlIdx = text.indexOf("](");
  if (openUrlIdx <= 0) return null;
  const label = text.slice(1, openUrlIdx);
  if (label.includes("[") || label.includes("\n")) return null;

  let depth = 0;
  let endIdx = -1;
  for (let i = openUrlIdx + 2; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") return null;
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      if (depth === 0) {
        endIdx = i;
        break;
      }
      depth -= 1;
    }
  }
  if (endIdx === -1) return null;
  const href = text.slice(openUrlIdx + 2, endIdx);
  if (!href.trim()) return null;
  return { fullMatch: text.slice(0, endIdx + 1), label, href };
}

function matchBareHttpUrlToken(text: string, prevChar: string): string | null {
  if (prevChar && /[A-Za-z0-9]/.test(prevChar)) return null;
  const match = text.match(/^https?:\/\/[^\s<>[\]"`\u4e00-\u9fff]+/i);
  if (!match) return null;
  let url = match[0];
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (/[.,;:!?'"，。；：！？）】》」』、]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const openCount = (url.match(/\(/g) || []).length;
      const closeCount = (url.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url.length > "https://".length ? url : null;
}

function renderLinkNode(
  key: string,
  linkText: string,
  rawHref: string,
  onPreviewLink?: (target: PreviewTarget) => void,
): React.ReactNode {
  const trimmedHref = rawHref.trim();
  const meta = detectLinkFileType(trimmedHref);
  const safeHref = resolveSafeHref(trimmedHref);
  const previewType = meta && (meta.type === "md" || meta.type === "json") ? meta.type : null;
  const isPreviewable = Boolean(onPreviewLink) && previewType !== null;

  return (
    <a
      key={key}
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      title={
        meta
          ? `${meta.tooltip}: ${trimmedHref}${isPreviewable ? " (点击预览，Cmd/Ctrl+点击新标签打开)" : ""}`
          : trimmedHref
      }
      onClick={
        isPreviewable && previewType
          ? (e) => {
              if (e.metaKey || e.ctrlKey) return;
              e.preventDefault();
              onPreviewLink?.({
                href: safeHref,
                title: linkText,
                type: previewType,
                rawHref: trimmedHref,
              });
            }
          : undefined
      }
      className={cn(
        "inline-flex items-center gap-1.5 text-cyan-600 underline decoration-cyan-400/50 underline-offset-2 hover:text-cyan-500 hover:decoration-cyan-500 dark:text-cyan-400 group align-baseline font-medium",
        isPreviewable && "cursor-pointer hover:decoration-cyan-400",
      )}
    >
      <span>{linkText}</span>
      {meta && (
        <span
          className={cn(
            "inline-flex items-center gap-0.5 rounded-sm border px-1 py-0 font-mono text-[9.5px] font-semibold tracking-wide no-underline uppercase leading-normal select-none transition-transform group-hover:scale-105",
            meta.badgeClass,
          )}
        >
          <span className="text-[10px] leading-none opacity-80">{meta.icon}</span>
          <span>{meta.label}</span>
        </span>
      )}
    </a>
  );
}

/**
 * Render inline Markdown formatting, math pills, links, and escapes into React nodes.
 */
export function renderInline(
  text: string,
  onPreviewLink?: (target: PreviewTarget) => void,
): React.ReactNode[] {
  // Tokenize bold, italic, code, link, math, tags, escapes
  const tokens: React.ReactNode[] = [];
  let remaining = text;
  let prevChar = "";
  let keyIdx = 0;

  while (remaining.length > 0) {
    // 0. Escaped characters: \$ -> $, \% -> %, \* -> *, \_ -> _, etc.
    if (remaining.startsWith("\\") && remaining.length > 1) {
      const nextChar = remaining[1];
      if (/[\\`*_{}[\]()#+\-.!$%]/.test(nextChar)) {
        tokens.push(<React.Fragment key={`esc-${keyIdx++}`}>{nextChar}</React.Fragment>);
        prevChar = nextChar;
        remaining = remaining.slice(2);
        continue;
      }
    }

    // 0.5 HTML Comments: <!-- ... --> (ignore / hide)
    const commentMatch = remaining.match(/^<!--[\s\S]*?-->/);
    if (commentMatch) {
      remaining = remaining.slice(commentMatch[0].length);
      continue;
    }

    // 0.6 HTML Line Break: <br>, <br/>, <br /> (case-insensitive)
    const brMatch = remaining.match(/^<br\s*\/?>/i);
    if (brMatch) {
      tokens.push(<br key={`br-${keyIdx++}`} />);
      prevChar = "\n";
      remaining = remaining.slice(brMatch[0].length);
      continue;
    }

    // 1. Code: `code`
    const codeMatch = remaining.match(/^`([^`]+)`/);
    if (codeMatch) {
      const codeText = codeMatch[1];
      const keepTogether = codeText.length <= 36 && !codeText.includes("\n");
      tokens.push(
        <code
          key={`code-${keyIdx++}`}
          className={cn(
            "rounded border border-slate-200/70 bg-slate-100/90 px-1.5 py-[1px] font-mono text-[0.86em] text-cyan-700 dark:border-slate-700/60 dark:bg-slate-800/90 dark:text-cyan-300",
            keepTogether && "whitespace-nowrap",
          )}
        >
          {codeText}
        </code>,
      );
      prevChar = "`";
      remaining = remaining.slice(codeMatch[0].length);
      continue;
    }

    // 2. Math: $$...$$ or $...$ (strictly disambiguated from financial currency)
    const mathToken = matchInlineMathToken(remaining, prevChar);
    if (mathToken) {
      tokens.push(
        <span
          key={`math-${keyIdx++}`}
          className="inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded-lg border border-cyan-300/70 bg-cyan-50/70 text-cyan-950 dark:border-cyan-500/40 dark:bg-cyan-950/30 dark:text-cyan-200 font-mono text-xs shadow-xs align-middle"
        >
          {parseMathFormula(mathToken.mathContent)}
        </span>,
      );
      prevChar = "$";
      remaining = remaining.slice(mathToken.fullMatch.length);
      continue;
    }

    // 3. Link: [text](url)
    const linkToken = matchMarkdownLinkToken(remaining);
    if (linkToken) {
      tokens.push(
        renderLinkNode(`link-${keyIdx++}`, linkToken.label, linkToken.href, onPreviewLink),
      );
      prevChar = ")";
      remaining = remaining.slice(linkToken.fullMatch.length);
      continue;
    }

    // 3.5 Bare external URL: https://...
    const bareUrl = matchBareHttpUrlToken(remaining, prevChar);
    if (bareUrl) {
      tokens.push(renderLinkNode(`url-${keyIdx++}`, bareUrl, bareUrl, onPreviewLink));
      prevChar = bareUrl[bareUrl.length - 1] || "";
      remaining = remaining.slice(bareUrl.length);
      continue;
    }

    // 4. Bold: **text**
    const boldMatch = remaining.match(/^\*\*([^*]+)\*\*/);
    if (boldMatch) {
      const inner = boldMatch[1];
      tokens.push(
        <strong
          key={`bold-${keyIdx++}`}
          className="font-semibold text-slate-900 dark:text-slate-100"
        >
          {renderInline(inner, onPreviewLink)}
        </strong>,
      );
      prevChar = "*";
      remaining = remaining.slice(boldMatch[0].length);
      continue;
    }

    // 5. Italic: *text*
    const italicMatch = remaining.match(/^\*([^*]+)\*/);
    if (italicMatch) {
      tokens.push(
        <em key={`italic-${keyIdx++}`} className="italic text-slate-700 dark:text-slate-300">
          {renderInline(italicMatch[1], onPreviewLink)}
        </em>,
      );
      prevChar = "*";
      remaining = remaining.slice(italicMatch[0].length);
      continue;
    }

    // 6. Plain text until next special token (including \)
    const nextSpecial = remaining.search(/[\\`$*[<]|https?:\/\//i);
    if (nextSpecial === -1) {
      tokens.push(<React.Fragment key={`text-${keyIdx++}`}>{remaining}</React.Fragment>);
      break;
    } else if (nextSpecial === 0) {
      // Unmatched single character (e.g. single *, $, <, or non-URL h)
      const ch = remaining[0];
      tokens.push(<React.Fragment key={`char-${keyIdx++}`}>{ch}</React.Fragment>);
      prevChar = ch;
      remaining = remaining.slice(1);
    } else {
      const plainChunk = remaining.slice(0, nextSpecial);
      tokens.push(<React.Fragment key={`text-${keyIdx++}`}>{plainChunk}</React.Fragment>);
      prevChar = plainChunk[plainChunk.length - 1] || prevChar;
      remaining = remaining.slice(nextSpecial);
    }
  }

  return tokens;
}
