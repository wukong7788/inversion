import type { OptionCardData } from "~/components/agent/option-strategy-visual-card";
import type { MarkdownListItem } from "./types";

const IGNORED_UPPER_WORDS = new Set([
  "PUT",
  "CALL",
  "CSP",
  "LEAP",
  "LEAPS",
  "BULL",
  "BEAR",
  "PMCC",
  "ETF",
  "DTE",
  "OI",
  "IV",
  "HV",
  "IVP",
  "RV",
  "USD",
  "IBKR",
  "MCP",
  "CLI",
  "FROZEN",
  "MID",
  "NET",
  "MAX",
  "MIN",
  "BE",
  "ROR",
  "BUY",
  "SELL",
  "LONG",
  "SHORT",
  "SPREAD",
  "CREDIT",
  "DEBIT",
  "COLLAR",
  "WHEEL",
  "IRON",
  "CONDOR",
  "RATIO",
  "RISK",
  "OTM",
  "ITM",
  "ATM",
  "GTC",
  "NEW",
  "WEB",
  "US",
  "CN",
  "HK",
  "OR",
  "VS",
  "AND",
  "THE",
  "FOR",
  "TOP",
  "IVR",
  "POP",
  "OK",
  "NO",
  "Q1",
  "Q2",
  "Q3",
  "Q4",
  "FY",
]);

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .trim();
}

function extractSymbol(plainTitle: string): string | undefined {
  const withoutMarkers = plainTitle
    .replace(/【\s*[ABC]\s*级\s*】/g, " ")
    .replace(/\b[ABC]\s*级(?:研究|候选|推荐|观察)?/g, " ")
    .replace(/\b(?:Option|Plan|Case|Tier|Group)\s+[A-Z]\b/gi, " ")
    .replace(/(?:方案|策略|组合|候选)\s*[A-Z]\b/g, " ");

  const dashHead = withoutMarkers.split(/\s*[—–-]{1,2}\s*/)[0] ?? "";
  const headMatches = dashHead.matchAll(/\b([A-Z]{1,5})\b/g);
  const headCandidates: string[] = [];
  for (const m of headMatches) {
    const token = m[1];
    if (!IGNORED_UPPER_WORDS.has(token)) {
      headCandidates.push(token);
    }
  }
  // Prefer the rightmost valid symbol before the strategy separator (e.g., "Option A: TSM — Spread" or "1. AAPL — Spread"),
  // avoiding standalone scheme labels like "A:" when a ticker follows.
  if (headCandidates.length > 0) {
    const nonSingle = headCandidates.filter((token) => token.length >= 2);
    return nonSingle[0] ?? headCandidates[headCandidates.length - 1];
  }

  const allMatches = withoutMarkers.matchAll(/\b([A-Z]{1,5})\b/g);
  for (const m of allMatches) {
    const token = m[1];
    if (!IGNORED_UPPER_WORDS.has(token)) {
      return token;
    }
  }
  return undefined;
}

function extractGrade(plainTitle: string): string | undefined {
  const bracketed = plainTitle.match(/【\s*([ABC])\s*级\s*】/);
  if (bracketed) return bracketed[1];
  const plain = plainTitle.match(/\b([ABC])\s*级(?:研究|候选|推荐|观察)?/);
  if (plain) return plain[1];
  return undefined;
}

function extractStrategyName(plainTitle: string, symbol: string): string | undefined {
  const dashSplit = plainTitle.split(/\s*[—–-]{1,2}\s*/);
  if (dashSplit.length >= 2) {
    const candidate = dashSplit
      .slice(1)
      .join(" — ")
      .replace(/[（(][^）)]*[）)]\s*$/, "")
      .trim();
    if (candidate) return candidate;
  }
  const afterSymbol = plainTitle.split(symbol)[1]?.trim();
  if (afterSymbol) {
    return afterSymbol.replace(/^[\s:：—–-]+/, "").trim() || undefined;
  }
  return undefined;
}

function extractClause(text: string, labelPattern: RegExp): string | undefined {
  const match = text.match(labelPattern);
  if (!match) return undefined;
  const start = (match.index ?? 0) + match[0].length;
  const rest = text.slice(start).trim();
  const stopIdx = rest.search(/[，；;。\n]|,(?!\d{3}\b)/);
  const raw = (stopIdx === -1 ? rest : rest.slice(0, stopIdx)).trim();
  return raw || undefined;
}

function formatExpiryAndDte(expiryLine: string): { expiry?: string; dte?: string } {
  const dates = Array.from(expiryLine.matchAll(/\b(20\d{2}-\d{2}-\d{2})\b/g)).map((m) => m[1]);
  const dtes = Array.from(expiryLine.matchAll(/(\d+)\s*DTE/gi)).map((m) => `${m[1]} DTE`);
  const months = expiryLine.match(/约\s*\d+\s*个?月/);

  const expiry = dates.length > 0 ? dates.join(" / ") : undefined;
  const dte = dtes.length > 0 ? dtes.join(" / ") : months ? months[0] : undefined;
  return { expiry, dte };
}

function cleanLegsSummary(strikeLine: string): string | undefined {
  const content = strikeLine
    .replace(/^(?:Strike\s*选择|行权价(?:选择)?|合约结构|腿结构)\s*[:：]\s*/i, "")
    .trim();
  if (!content) return undefined;
  const cutIdx = content.search(/[（(。；;]/);
  const primary = (cutIdx === -1 ? content : content.slice(0, cutIdx)).trim();
  return primary || undefined;
}

/**
 * Attempts to extract a structured option strategy card from a plain-Markdown
 * recommendation list item containing a "结构与参数原则" sub-section.
 */
export function extractOptionCardFromMarkdownListItem(item: MarkdownListItem): {
  card: OptionCardData;
  structureSublistIndex: number;
  structureItemIndex: number;
} | null {
  if (!item.sublists || item.sublists.length === 0) return null;

  let structureSublistIndex = -1;
  let structureItemIndex = -1;
  let structureItem: MarkdownListItem | null = null;

  for (let sIdx = 0; sIdx < item.sublists.length; sIdx++) {
    const sublist = item.sublists[sIdx];
    for (let iIdx = 0; iIdx < sublist.items.length; iIdx++) {
      const candidate = sublist.items[iIdx];
      const plain = stripInlineMarkdown(candidate.text);
      if (
        /^(?:结构与参数原则|合约与参数|期权结构|策略参数)/.test(plain) &&
        candidate.sublists &&
        candidate.sublists.length > 0
      ) {
        structureSublistIndex = sIdx;
        structureItemIndex = iIdx;
        structureItem = candidate;
        break;
      }
    }
    if (structureItem) break;
  }

  if (!structureItem || !structureItem.sublists) return null;

  const plainTitle = stripInlineMarkdown(item.text);
  const symbol = extractSymbol(plainTitle);
  if (!symbol) return null;

  const grade = extractGrade(plainTitle);
  const strategy = extractStrategyName(plainTitle, symbol);
  const structureHeader = stripInlineMarkdown(structureItem.text);
  const spotMatch = structureHeader.match(/(?:现价|当前价|股价)[^$]*(\$[\d,.]+)/);
  const spotPrice = spotMatch?.[1];

  const detailLines = structureItem.sublists
    .flatMap((list) => list.items.map((sub) => stripInlineMarkdown(sub.text)))
    .filter(Boolean);

  if (detailLines.length < 2) return null;

  let expiry: string | undefined;
  let dte: string | undefined;
  let legs: string | undefined;
  let pricingLabel: string | undefined;
  let pricingValue: string | undefined;
  let maxProfit: string | undefined;
  let maxLoss: string | undefined;
  let breakeven: string | undefined;
  let quantity: string | undefined;
  const tags: string[] = [];
  const noteParts: string[] = [];

  for (const line of detailLines) {
    if (/^(?:推荐)?到期日\s*[:：]/.test(line)) {
      const parsed = formatExpiryAndDte(line);
      expiry = parsed.expiry;
      dte = parsed.dte;
      continue;
    }

    if (/^(?:Strike\s*选择|行权价(?:选择)?|合约结构|腿结构)\s*[:：]/i.test(line)) {
      legs = cleanLegsSummary(line);
      const oiMatch = line.match(/OI\s*[=≈:]?\s*([\d,]+)/i);
      if (oiMatch) tags.push(`OI ${oiMatch[1]}`);
      const deltaMatch = line.match(/Delta\s*[=≈:]?\s*(-?\d+(?:\.\d+)?)/i);
      if (deltaMatch) tags.push(`Delta ${deltaMatch[1]}`);
      continue;
    }

    if (/^(?:执行纪律|收益与风险|盈亏参数|交易纪律)\s*[:：]/.test(line)) {
      const widthMatch = line.match(/Width\s*(\$[\d,.]+)/i);
      if (widthMatch) tags.push(`Width ${widthMatch[1]}`);

      const creditMatch = line.match(
        /(?:Combo\s*)?(Mid\s*Credit|Net\s*Credit|Credit)\s*([≥>≤<≈=]?\s*\$[\d,.]+(?:\s*[（(][^）)]+[）)])?)/i,
      );
      const debitMatch = line.match(
        /(?:Combo\s*)?(Mid\s*Debit|Net\s*Debit|Debit)\s*([≥>≤<≈=]?\s*\$[\d,.]+(?:\s*[（(][^）)]+[）)])?)/i,
      );
      if (creditMatch) {
        pricingLabel = `参考组合 ${creditMatch[1].replace(/\s+/g, " ")}`;
        pricingValue = creditMatch[2].replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
        const ratioMatch = creditMatch[2].match(/[（(]([^）)]+)[）)]/);
        if (ratioMatch) tags.push(ratioMatch[1]);
      } else if (debitMatch) {
        pricingLabel = `参考组合 ${debitMatch[1].replace(/\s+/g, " ")}`;
        pricingValue = debitMatch[2].replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
        const ratioMatch = debitMatch[2].match(/[（(]([^）)]+)[）)]/);
        if (ratioMatch) tags.push(ratioMatch[1]);
      }

      maxProfit = extractClause(line, /最大(?:收益|盈利)\s*(?:为|约|[=:])?\s*/);
      if (maxProfit) {
        maxProfit = maxProfit.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
      }
      maxLoss = extractClause(line, /最大亏损\s*(?:为|约|[=:])?\s*/);
      if (maxLoss) {
        maxLoss = maxLoss.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
      }
      breakeven = extractClause(line, /(?:到期)?盈亏平衡(?:点)?\s*(?:为|约|[=:])?\s*/);
      if (breakeven) {
        breakeven = breakeven.replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
      }

      const minCredit = extractClause(line, /硬底线\s*Minimum\s*Credit\s*=?\s*/i);
      if (minCredit) {
        noteParts.push(`硬底线 Minimum Credit ${minCredit}`);
      }
      const maxDebit = extractClause(line, /硬上限\s*Maximum\s*Debit\s*=?\s*/i);
      if (maxDebit) {
        noteParts.push(`硬上限 Maximum Debit ${maxDebit}`);
      }
      continue;
    }

    if (/^(?:组合影响与数量|仓位与数量|数量与影响)\s*[:：]/.test(line)) {
      const qtyMatch = line.match(/(\d+)\s*组/);
      if (qtyMatch) quantity = qtyMatch[1];
      const netLiqMatch = line.match(/NetLiq\s*[\d.]+%/i);
      if (netLiqMatch) tags.push(netLiqMatch[0]);
      noteParts.push(line.replace(/^(?:组合影响与数量|仓位与数量|数量与影响)\s*[:：]\s*/, ""));
    }
  }

  const metricCount = [pricingValue, breakeven, maxLoss, maxProfit].filter(Boolean).length;
  if (!legs || metricCount < 2) {
    return null;
  }

  return {
    card: {
      badge: grade ? `${grade}级研究候选：${symbol}${strategy ? ` ${strategy}` : ""}` : undefined,
      grade,
      symbol,
      strategy,
      expiry,
      dte,
      legs,
      spotPrice,
      pricingLabel,
      pricingValue,
      breakeven,
      maxLoss,
      maxProfit,
      quantity,
      tags: tags.slice(0, 5),
      note: noteParts.length > 0 ? noteParts.join("；") : undefined,
    },
    structureSublistIndex,
    structureItemIndex,
  };
}
