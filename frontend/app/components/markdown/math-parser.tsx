import React from "react";

interface MathSymbolRule {
  pattern: RegExp;
  text?: string;
  className?: string;
}

const MATH_SYMBOL_RULES: MathSymbolRule[] = [
  { pattern: /^\\times/, text: "×", className: "mx-1 font-semibold text-slate-500" },
  { pattern: /^\\cdot/, text: "·", className: "mx-1 text-slate-500" },
  { pattern: /^\\geq?/, text: "≥", className: "mx-1 font-semibold" },
  { pattern: /^\\leq?/, text: "≤", className: "mx-1 font-semibold" },
  { pattern: /^\\approx/, text: "≈", className: "mx-1 font-semibold" },
  { pattern: /^\\pm/, text: "±", className: "mx-1 font-semibold" },
  { pattern: /^\\%/, text: "%" },
  { pattern: /^\\\$/, text: "$" },
  { pattern: /^\\q?quad/, className: "mx-2" },
  { pattern: /^\\[,;]/, className: "mx-0.5" },
];

function extractBracedContent(str: string): { content: string; length: number } | null {
  if (!str.startsWith("{")) return null;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === "{") depth++;
    else if (str[i] === "}") {
      depth--;
      if (depth === 0) {
        return { content: str.slice(1, i), length: i + 1 };
      }
    }
  }
  return null;
}

/**
 * Parse a LaTeX math expression into styled React nodes.
 */
export function parseMathFormula(latex: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let remaining = latex.trim();
  let keyIdx = 0;

  while (remaining.length > 0) {
    // 1. \frac{num}{den}
    if (remaining.startsWith("\\frac")) {
      const afterFrac = remaining.slice(5).trimStart();
      const numMatch = extractBracedContent(afterFrac);
      if (numMatch) {
        const afterNum = afterFrac.slice(numMatch.length).trimStart();
        const denMatch = extractBracedContent(afterNum);
        if (denMatch) {
          nodes.push(
            <span
              key={`frac-${keyIdx++}`}
              className="inline-flex flex-col items-center justify-center align-middle mx-1.5 text-xs font-sans"
            >
              <span className="border-b border-cyan-600/70 dark:border-cyan-400/70 px-1 pb-0.5 text-center font-semibold leading-tight">
                {parseMathFormula(numMatch.content)}
              </span>
              <span className="px-1 pt-0.5 text-center font-semibold leading-tight text-slate-700 dark:text-slate-300">
                {parseMathFormula(denMatch.content)}
              </span>
            </span>,
          );
          const consumed =
            5 +
            (remaining.slice(5).length - afterFrac.length) +
            numMatch.length +
            (afterFrac.slice(numMatch.length).length - afterNum.length) +
            denMatch.length;
          remaining = remaining.slice(consumed);
          continue;
        }
      }
    }

    // 2. \text{...} or \mathrm{...} or \operatorname{...}
    const textCmdMatch = remaining.match(/^\\(text|mathrm|operatorname)/);
    if (textCmdMatch) {
      const prefixLen = textCmdMatch[0].length;
      const afterCmd = remaining.slice(prefixLen).trimStart();
      const braced = extractBracedContent(afterCmd);
      if (braced) {
        nodes.push(
          <span
            key={`text-${keyIdx++}`}
            className="font-sans font-semibold not-italic px-0.5 text-slate-900 dark:text-slate-100"
          >
            {braced.content}
          </span>,
        );
        const consumed =
          prefixLen + (remaining.slice(prefixLen).length - afterCmd.length) + braced.length;
        remaining = remaining.slice(consumed);
        continue;
      }
    }

    // 3. Subscript: _{...} or _char
    const subMatch = remaining.match(/^_(\{([^}]+)\}|([a-zA-Z0-9]))/);
    if (subMatch) {
      const subText = subMatch[2] || subMatch[3];
      nodes.push(
        <sub
          key={`sub-${keyIdx++}`}
          className="text-[10px] font-mono font-medium text-cyan-700 dark:text-cyan-300"
        >
          {subText}
        </sub>,
      );
      remaining = remaining.slice(subMatch[0].length);
      continue;
    }

    // 4. Superscript: ^{...} or ^char
    const supMatch = remaining.match(/^\^(\{([^}]+)\}|([a-zA-Z0-9]))/);
    if (supMatch) {
      const supText = supMatch[2] || supMatch[3];
      nodes.push(
        <sup
          key={`sup-${keyIdx++}`}
          className="text-[10px] font-mono font-medium text-cyan-700 dark:text-cyan-300"
        >
          {supText}
        </sup>,
      );
      remaining = remaining.slice(supMatch[0].length);
      continue;
    }

    // 5. Symbols & operators
    let matchedSymbol = false;
    for (const rule of MATH_SYMBOL_RULES) {
      const symMatch = remaining.match(rule.pattern);
      if (symMatch) {
        nodes.push(
          <span key={`sym-${keyIdx++}`} className={rule.className}>
            {rule.text}
          </span>,
        );
        remaining = remaining.slice(symMatch[0].length);
        matchedSymbol = true;
        break;
      }
    }
    if (matchedSymbol) {
      continue;
    }

    // 6. Plain characters & operators
    const nextSpecial = remaining.slice(1).search(/[\\[{}^_]/);
    if (nextSpecial === -1) {
      nodes.push(<span key={`plain-${keyIdx++}`}>{remaining}</span>);
      break;
    } else {
      nodes.push(<span key={`plain-${keyIdx++}`}>{remaining.slice(0, nextSpecial + 1)}</span>);
      remaining = remaining.slice(nextSpecial + 1);
    }
  }

  return nodes;
}

function isValidInlineMathToken(inner: string, prevChar: string, afterChar: string): boolean {
  if (!inner || /^\s|\s$/.test(inner)) return false;
  // Never cross backticks or markdown link syntax
  if (inner.includes("`") || /\[[^\]]*\]\([^)]*\)/.test(inner)) return false;
  // Currency prefixes like NT$586B / US$100 or adjacent currency amounts like $2.67 ... $3.02 / $NVDA
  if (/[A-Za-z0-9]/.test(prevChar) || /[A-Za-z0-9]/.test(afterChar)) return false;
  // Explicit LaTeX commands/scripts or pure symbolic formulas qualify; CJK prose without LaTeX commands is currency text
  const hasLatexSyntax = /[\\^_{}]/.test(inner);
  if (hasLatexSyntax) return true;
  if (/[\u4e00-\u9fff]/.test(inner)) return false;
  if (/^\s*[+-]?\d[\d,.]*\s*[KMBTkmbt%]?\s*$/.test(inner)) return false;
  return /[=<>±×÷∑√]/.test(inner);
}

/**
 * Match an inline $$...$$ or $...$ math token at the start of text while avoiding currency amounts.
 */
export function matchInlineMathToken(
  text: string,
  prevChar: string,
): { fullMatch: string; mathContent: string } | null {
  if (text.startsWith("$$")) {
    const doubleMatch = text.match(/^\$\$([^$\n]+)\$\$/);
    if (!doubleMatch) return null;
    const rawInner = doubleMatch[1];
    if (rawInner.includes("`")) return null;
    const trimmed = rawInner.trim();
    if (!trimmed) return null;
    return { fullMatch: doubleMatch[0], mathContent: trimmed };
  }

  if (!text.startsWith("$")) return null;
  const singleMatch = text.match(/^\$([^$\n]+)\$/);
  if (!singleMatch) return null;
  const rawInner = singleMatch[1];
  const afterChar = text[singleMatch[0].length] || "";
  if (!isValidInlineMathToken(rawInner, prevChar, afterChar)) return null;
  return { fullMatch: singleMatch[0], mathContent: rawInner.trim() };
}
