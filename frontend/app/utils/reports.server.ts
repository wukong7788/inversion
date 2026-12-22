import fs from "fs/promises";
import path from "path";
import { getEarningsReportsDir } from "./paths.server";

export type ReportTag = "analyst" | "thesis" | "earnings";

export interface ReportMeta {
  id: string; // Relative path, e.g., "analyst/AI_CHIPS_CLOUD_MULTI_FACTOR_ANALYSIS_2026Q2.md", "AMD/AMD_THESIS_2026Q2.md", or "AMD/AMD_2026Q2.md"
  tag: ReportTag;
  filename: string;
  title: string;
  symbol: string | null;
  symbols: string[];
  period: string | null;
  isTtm: boolean;
  date: string | null;
  size: number;
  mtime: string;
  excerpt?: string;
}

export interface ReportsOverview {
  analyst: ReportMeta[];
  thesis: ReportMeta[];
  earnings: ReportMeta[];
  availableSymbols: string[];
  excludedEarningsReports: number;
}

// Legacy reports written through an expanding shell lost dollar amounts.
const BROKEN_EARNINGS_AMOUNT = /zsh\.\d|(?<![\w$\\])[+-]?\.\d+/i;
const POSITIVE_EARNINGS_HEADING = /^#{2,3}\s+.*(?:正面|亮点|做得好|优势|Positive|Bullish)/im;
const NEGATIVE_EARNINGS_HEADING =
  /^#{2,3}\s+.*(?:负面|不足|风险|隐忧|做得不好|Negative|Bearish|Risk)/im;
const NEXT_REPORT_HEADING = /^#{1,3}\s+/m;
const FINDING_ITEM = /^\s*(?:[-*]|\d+[.、])\s+\S/m;

export function hasBrokenEarningsAmount(content: string): boolean {
  return BROKEN_EARNINGS_AMOUNT.test(content);
}

function hasFindingsSection(content: string, headingPattern: RegExp): boolean {
  const heading = headingPattern.exec(content);
  if (!heading || heading.index === undefined) return false;
  const sectionStart = heading.index + heading[0].length;
  const remaining = content.slice(sectionStart);
  const nextHeading = NEXT_REPORT_HEADING.exec(remaining);
  return FINDING_ITEM.test(nextHeading ? remaining.slice(0, nextHeading.index) : remaining);
}

export function hasInvalidEarningsReport(content: string): boolean {
  return (
    hasBrokenEarningsAmount(content) ||
    !hasFindingsSection(content, POSITIVE_EARNINGS_HEADING) ||
    !hasFindingsSection(content, NEGATIVE_EARNINGS_HEADING)
  );
}

export function getReportsDir(): string {
  return getEarningsReportsDir();
}

function isThesisFilename(filename: string): boolean {
  return /_THESIS(?:_|\.|$)/i.test(filename);
}

function parsePeriodFromFilename(filename: string): string | null {
  const match = filename.match(/(?:FY)?(20\d{2}Q[1-4])/i);
  if (match) return match[0].toUpperCase();
  return null;
}

function parsePeriodFromContent(content: string, filename: string): string | null {
  const fnMatch = parsePeriodFromFilename(filename);
  if (fnMatch) return fnMatch;
  const match = content.match(
    /\*{0,2}(?:最新财报周期|财报周期|覆盖周期|基准财季)\*{0,2}[:：]\s*(?:FY)?(20\d{2}Q[1-4])/i,
  );
  if (match) {
    const periodMatch = match[0].match(/(?:FY)?(20\d{2}Q[1-4])/i);
    if (periodMatch) return periodMatch[0].toUpperCase();
  }
  const titleMatch = content.match(/·\s*(?:FY)?(20\d{2}Q[1-4])/i);
  if (titleMatch) return titleMatch[1].toUpperCase();
  return null;
}

function parseTitleFromContent(content: string, fallback: string): string {
  const lines = content.split("\n", 15);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("# ")) {
      // Strip leading emoji and "# "
      const clean = trimmed.slice(2).trim();
      return clean.replace(/^[\p{Emoji}\s]+/u, "").trim() || clean;
    }
  }
  return fallback;
}

export function parseDateFromContent(content: string, filename: string): string | null {
  // 1. Prefer YAML frontmatter date keys when present
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (frontmatter) {
    const fmDate = frontmatter[1].match(
      /^\s*(?:as_of_date|release_date|published_at|report_date|date)\s*:\s*["'`]?(\d{4}-\d{2}-\d{2})["'`]?/im,
    );
    if (fmDate) return fmDate[1];
  }

  // 2. Restrict explicit publication/release label scan to the document header window
  const headerWindow = content.split(/\r?\n/, 25).join("\n").slice(0, 2000);
  const headerLabelDate = headerWindow.match(
    /(?:(?:披露日|发布日|发布时间|会议日期|基准时间|报告日期|更新日期)\*{0,2}\s*[:：]?\s*|(?:as_of_date|release_date|published_at|report_date)\s*[:=]\s*)["'`]?(\d{4}-\d{2}-\d{2})["'`]?/i,
  );
  if (headerLabelDate) return headerLabelDate[1];

  // 3. Fallback to first date anywhere in content, then filename YYYYMMDD
  const dateMatch = content.match(/(\d{4}-\d{2}-\d{2})/);
  if (dateMatch) return dateMatch[1];

  const fnMatch = filename.match(/(20\d{2})(\d{2})(\d{2})/);
  if (fnMatch) return `${fnMatch[1]}-${fnMatch[2]}-${fnMatch[3]}`;

  return null;
}

function cleanExcerptText(text: string): string {
  return text
    .replace(/^>\s*/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, "")
    .replace(/\*{1,3}(.*?)\*{1,3}/g, "$1")
    .replace(/_{1,3}(.*?)_{1,3}/g, "$1")
    .replace(/`{1,3}(.*?)`{1,3}/g, "$1")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/\$\$(.*?)\$\$/g, "$1")
    .replace(/\$(.*?)\$/g, "$1")
    .replace(/\\/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isMetadataLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (
    trimmed.startsWith("#") ||
    trimmed.startsWith("---") ||
    trimmed.startsWith("|") ||
    trimmed.startsWith("<!--")
  ) {
    return true;
  }
  if (
    /^\*{0,2}(?:基准时间|分析标的|研究标的|标的代码|方法论体系|会议日期|参会高管|信源出处|时间跨度|基准最新财季|最新股价|总市值|综合投资评级|综合评级)\*{0,2}[:：]/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  return false;
}

function extractFromHeading(content: string, headingPattern: RegExp, maxLen = 190): string | null {
  const match = content.match(headingPattern);
  if (!match || match.index === undefined) return null;

  const afterHeading = content.slice(match.index + match[0].length);
  const nextHeaderMatch = afterHeading.match(/\n(?:\s*#{1,3}\s+|---)/);
  const sectionContent =
    nextHeaderMatch && nextHeaderMatch.index !== undefined
      ? afterHeading.slice(0, nextHeaderMatch.index)
      : afterHeading.slice(0, 1500);

  const lines = sectionContent.split("\n");
  const extractedItems: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (isMetadataLine(trimmed)) continue;

    const cleanLine = cleanExcerptText(trimmed.replace(/^[-*•]\s+|\d+[.、\s]+/, ""));
    if (cleanLine.length > 5) {
      extractedItems.push(cleanLine);
      if (extractedItems.join(" ").length >= maxLen) break;
    }
  }

  if (extractedItems.length > 0) {
    return extractedItems.join(" ").slice(0, maxLen);
  }
  return null;
}

export function parseExcerptFromContent(
  content: string,
  filename?: string,
  targetSymbol?: string | null,
): string {
  // Priority 1: 正面信息与亮点 (Bullish Highlights / Positive Drivers)
  const bullish = extractFromHeading(
    content,
    /^#{1,3}\s*(?:\d+[.、\s]*)?(?:正面信息(?:与亮点)?|Bullish Highlights|Positive Drivers)[^\n]*/im,
  );
  if (bullish) return bullish;

  // Priority 2: Executive Summary (核心业务重点摘要 / 执行摘要 / 战略要点)
  const execSummary = extractFromHeading(
    content,
    /^#{1,3}\s*(?:\d+[.、\s]*)?(?:核心业务重点摘要|Executive Summary|执行摘要|重点摘要|业务亮点与核心进展|核心摘要与正面亮点)[^\n]*/im,
  );
  if (execSummary) return execSummary;

  // Priority 3: 核心业务重点摘要与量化亮点 / 行业量化发现 / 投资组合配置 (Industry Analysis)
  const quantFindings = extractFromHeading(
    content,
    /^#{1,3}\s*(?:\d+[.、\s]*)?(?:核心业务重点摘要与量化亮点|量化亮点|量化研判|量化发现|核心量化研判|核心量化发现|Key Quant (?:Findings|Insights)|投资组合配置指南|趋势总结与前瞻展望)[^\n]*/im,
  );
  if (quantFindings) return quantFindings;

  // Check for blockquote Key Quant Findings: e.g. > **三大核心量化研判重大校准与发现...**
  const bqMatch = content.match(
    />\s*\*{0,2}(?:(?:三大|两大|四大|核心)?量化(?:研判|发现|核心研判|核心发现)|Key Quant (?:Findings|Insights))\*{0,2}[:：]?([\s\S]*?)(?:\n\n|\n---|\n#|$)/i,
  );
  if (bqMatch) {
    const lines = bqMatch[1].split("\n");
    const bqItems: string[] = [];
    for (const l of lines) {
      const cleanLine = cleanExcerptText(l.replace(/^>\s*|\d+[.、\s]+|[-*•]\s+/, ""));
      if (cleanLine.length > 10 && !isMetadataLine(cleanLine)) {
        bqItems.push(cleanLine);
        if (bqItems.join(" ").length >= 180) break;
      }
    }
    if (bqItems.length > 0) {
      return bqItems.join(" ").slice(0, 180);
    }
  }

  // Priority 4: Target symbol-specific section (e.g. #### NVDA ...)
  if (targetSymbol) {
    const symHeadingRegex = new RegExp(`^#{2,4}\\s+.*?\\b${targetSymbol}\\b[^\\n]*`, "mi");
    const symSnippet = extractFromHeading(content, symHeadingRegex, 180);
    if (symSnippet) return symSnippet;
  }

  // Priority 5: Fallback to first non-metadata substantive line
  const lines = content.split("\n");
  const fallbackParagraphs: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (isMetadataLine(trimmed)) continue;
    const cleaned = cleanExcerptText(trimmed.replace(/^[-*•]\s+|\d+[.、\s]+/, ""));
    if (cleaned.length > 15) {
      fallbackParagraphs.push(cleaned);
      if (fallbackParagraphs.join(" ").length >= 160) break;
    }
  }

  return fallbackParagraphs.join(" ").slice(0, 160);
}

export function parseSymbolsFromContent(content: string, filename: string): string[] {
  const set = new Set<string>();

  // 1. Single symbol match from filename prefix (e.g. NVDA_ANALYSIS_... or AMD_THESIS_... or NVDA_FY2027Q2.md)
  const fnMatch = filename.match(/^([A-Z0-9]+)_(?:ANALYSIS|FY20\d{2}|20\d{2}|TTM|THESIS)/i);
  if (fnMatch) set.add(fnMatch[1].toUpperCase());

  // 2. YAML frontmatter symbols (e.g. symbols: [NVDA, TSM] or symbols: "NVDA, TSM")
  const frontmatterMatch = content.match(/^---\s*\n([\s\S]*?)\n---/);
  if (frontmatterMatch) {
    const fmLines = frontmatterMatch[1].split("\n");
    for (const line of fmLines) {
      const symLine = line.match(/^symbols\s*:\s*\[?(.*?)\]?\s*$/i);
      if (symLine) {
        const parts = symLine[1].split(/[\s,]+/);
        for (const p of parts) {
          const clean = p
            .replace(/['"[\]]/g, "")
            .trim()
            .toUpperCase();
          if (/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(clean)) set.add(clean);
        }
      }
    }
    // Explicit coverage metadata takes precedence over metric names in tables.
    if (set.size > 0) return Array.from(set);
  }

  // 3. Look for **分析标的** or **研究标的** section
  const targetSec = content.match(/\*\*(?:分析|研究)标的\*\*[:：]([\s\S]*?)(?:\n\n|\n##)/);
  if (targetSec) {
    const symMatches = targetSec[1].matchAll(/\*{2}([A-Z0-9.-]+)\*{2}/g);
    for (const m of symMatches) {
      const sym = m[1].toUpperCase();
      if (sym.length <= 10 && !sym.includes(":") && !/^\d+$/.test(sym)) {
        set.add(sym);
      }
    }
  }

  // 4. Look for table rows: | **SYMBOL** | or | SYMBOL |
  const tableMatches = content.matchAll(/^\|\s*\*{0,2}([A-Z0-9.-]+)\*{0,2}\s*\|/gm);
  for (const m of tableMatches) {
    const sym = m[1].trim().toUpperCase();
    if (
      sym !== "标的代码" &&
      sym !== "标的" &&
      sym !== "SYMBOL" &&
      sym.length <= 10 &&
      !sym.includes("-") &&
      !sym.includes(":") &&
      !/^\d+$/.test(sym)
    ) {
      set.add(sym);
    }
  }

  return Array.from(set);
}

export async function listAnalystReports(): Promise<ReportMeta[]> {
  const baseDir = getReportsDir();
  const analystDir = path.join(baseDir, "analyst");
  const results: ReportMeta[] = [];

  try {
    const entries = await fs.readdir(analystDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(analystDir, entry.name);
      try {
        const stats = await fs.stat(fullPath);
        const snippet = await fs.readFile(fullPath, "utf-8");
        const title = parseTitleFromContent(
          snippet,
          entry.name.replace(/\.md$/i, "").replace(/_/g, " "),
        );
        const period = parsePeriodFromFilename(entry.name);
        const date = parseDateFromContent(snippet, entry.name);
        const excerpt = parseExcerptFromContent(snippet);

        // Extract covered symbols
        const symbols = parseSymbolsFromContent(snippet, entry.name);
        const singleSymbolMatch = entry.name.match(/^([A-Z0-9]+)_ANALYSIS_/i);
        const symbol = singleSymbolMatch
          ? singleSymbolMatch[1].toUpperCase()
          : symbols.length === 1
            ? symbols[0]
            : null;

        results.push({
          id: `analyst/${entry.name}`,
          tag: "analyst",
          filename: entry.name,
          title,
          symbol,
          symbols,
          period,
          isTtm: entry.name.toUpperCase().includes("TTM"),
          date: date || stats.mtime.toISOString().slice(0, 10),
          size: stats.size,
          mtime: stats.mtime.toISOString(),
          excerpt,
        });
      } catch (err) {
        console.warn(`Failed to parse analyst report ${entry.name}:`, err);
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Error reading analyst directory:", err);
    }
  }

  // The content date describes the covered event, not when this report was written.
  results.sort((a, b) => b.mtime.localeCompare(a.mtime) || a.id.localeCompare(b.id));
  return results;
}

export async function listThesisReports(): Promise<ReportMeta[]> {
  const baseDir = getReportsDir();
  const reports: ReportMeta[] = [];

  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "analyst" || entry.name.startsWith(".")) {
        continue;
      }

      const symbol = entry.name.toUpperCase();
      const symbolDir = path.join(baseDir, entry.name);

      try {
        const subFiles = await fs.readdir(symbolDir, { withFileTypes: true });
        for (const sub of subFiles) {
          if (!sub.isFile() || !sub.name.endsWith(".md") || sub.name.startsWith(".")) {
            continue;
          }
          if (!isThesisFilename(sub.name)) {
            continue;
          }
          const fullPath = path.join(symbolDir, sub.name);
          try {
            const stats = await fs.stat(fullPath);
            const snippet = await fs.readFile(fullPath, "utf-8");
            const title = parseTitleFromContent(
              snippet,
              sub.name.replace(/\.md$/i, "").replace(/_/g, " "),
            );
            const period = parsePeriodFromContent(snippet, sub.name);
            const date = parseDateFromContent(snippet, sub.name);
            const excerpt = parseExcerptFromContent(snippet, sub.name, symbol);

            reports.push({
              id: `${entry.name}/${sub.name}`,
              tag: "thesis",
              filename: sub.name,
              title,
              symbol,
              symbols: [symbol],
              period,
              isTtm: false,
              date: date || stats.mtime.toISOString().slice(0, 10),
              size: stats.size,
              mtime: stats.mtime.toISOString(),
              excerpt,
            });
          } catch (err) {
            console.warn(`Failed to parse thesis report ${entry.name}/${sub.name}:`, err);
          }
        }
      } catch (err) {
        console.warn(`Failed to read directory ${symbolDir}:`, err);
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Error reading reports directory for thesis:", err);
    }
  }

  reports.sort((a, b) => b.mtime.localeCompare(a.mtime) || a.id.localeCompare(b.id));
  return reports;
}

export async function listEarningsReports(): Promise<{
  reports: ReportMeta[];
  symbols: string[];
  excluded: number;
}> {
  const baseDir = getReportsDir();
  const reports: ReportMeta[] = [];
  const symbolsSet = new Set<string>();
  let excluded = 0;

  try {
    const entries = await fs.readdir(baseDir, { withFileTypes: true });

    // Earnings reports are single-symbol documents under per-ticker directories.
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "analyst" || entry.name.startsWith(".")) {
        continue;
      }

      const symbol = entry.name.toUpperCase();
      const symbolDir = path.join(baseDir, entry.name);

      try {
        const subFiles = await fs.readdir(symbolDir, { withFileTypes: true });
        for (const sub of subFiles) {
          if (!sub.isFile() || !sub.name.endsWith(".md") || sub.name.startsWith(".")) {
            continue;
          }
          if (isThesisFilename(sub.name)) {
            // Handled separately by listThesisReports
            continue;
          }
          const fullPath = path.join(symbolDir, sub.name);
          try {
            const stats = await fs.stat(fullPath);
            const snippet = await fs.readFile(fullPath, "utf-8");
            if (hasInvalidEarningsReport(snippet)) {
              excluded += 1;
              continue;
            }
            const title = parseTitleFromContent(
              snippet,
              sub.name.replace(/\.md$/i, "").replace(/_/g, " "),
            );
            const period = parsePeriodFromFilename(sub.name);
            const isTtm = sub.name.toUpperCase().includes("TTM");
            const date = parseDateFromContent(snippet, sub.name);
            const excerpt = parseExcerptFromContent(snippet);

            reports.push({
              id: `${entry.name}/${sub.name}`,
              tag: "earnings",
              filename: sub.name,
              title,
              symbol,
              symbols: [symbol],
              period,
              isTtm,
              date: date || stats.mtime.toISOString().slice(0, 10),
              size: stats.size,
              mtime: stats.mtime.toISOString(),
              excerpt,
            });
            symbolsSet.add(symbol);
          } catch (err) {
            console.warn(`Failed to parse report ${entry.name}/${sub.name}:`, err);
          }
        }
      } catch (err) {
        console.warn(`Failed to read directory ${symbolDir}:`, err);
      }
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("Error reading reports directory:", err);
    }
  }

  reports.sort((a, b) => b.mtime.localeCompare(a.mtime) || a.id.localeCompare(b.id));

  return {
    reports,
    symbols: Array.from(symbolsSet).sort(),
    excluded,
  };
}

export async function getReportsOverview(): Promise<ReportsOverview> {
  const [analyst, thesis, { reports: earnings, symbols, excluded }] = await Promise.all([
    listAnalystReports(),
    listThesisReports(),
    listEarningsReports(),
  ]);

  const allSymbols = new Set(symbols);
  for (const t of thesis) {
    if (t.symbol) allSymbols.add(t.symbol);
  }

  return {
    analyst,
    thesis,
    earnings,
    availableSymbols: Array.from(allSymbols).sort(),
    excludedEarningsReports: excluded,
  };
}

export async function getReportDocument(fileId: string): Promise<{
  meta: ReportMeta;
  content: string;
} | null> {
  if (!fileId || typeof fileId !== "string") return null;

  // Security: prevent null bytes and absolute paths
  if (fileId.includes("\0") || path.isAbsolute(fileId)) return null;

  // Normalize path and prevent directory traversal
  const baseDir = path.resolve(getReportsDir());
  const safePath = path.normalize(fileId).replace(/^(\.\.(\/|\\|$))+/, "");
  if (path.dirname(safePath) === ".") return null;
  const targetPath = path.resolve(baseDir, safePath);

  // Must reside strictly within baseDir
  const baseDirWithSep = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
  if (!targetPath.startsWith(baseDirWithSep)) return null;

  // A report directory can contain symlinks; lexical containment alone does
  // not prevent a link from resolving to a Markdown file outside the root.
  const [realBaseDir, realTargetPath] = await Promise.all([
    fs.realpath(baseDir).catch(() => null),
    fs.realpath(targetPath).catch(() => null),
  ]);
  if (!realBaseDir || !realTargetPath || !realTargetPath.startsWith(realBaseDir + path.sep)) {
    return null;
  }

  // Must be a markdown file
  if (!targetPath.endsWith(".md")) return null;

  try {
    const stats = await fs.stat(targetPath);
    if (!stats.isFile()) return null;

    const content = await fs.readFile(targetPath, "utf-8");
    const filename = path.basename(targetPath);
    const tag: ReportTag = safePath.startsWith("analyst")
      ? "analyst"
      : isThesisFilename(filename)
        ? "thesis"
        : "earnings";
    if (tag === "earnings" && hasInvalidEarningsReport(content)) return null;
    const isTtm = filename.toUpperCase().includes("TTM");
    const period = parsePeriodFromContent(content, filename);
    const date = parseDateFromContent(content, filename);
    const title = parseTitleFromContent(content, filename.replace(/\.md$/i, "").replace(/_/g, " "));

    // Extract symbol if applicable
    const parentDir = path.dirname(safePath);
    let symbol: string | null = null;
    if (parentDir !== "." && parentDir !== "analyst") {
      symbol = parentDir.toUpperCase();
    } else {
      const match = filename.match(/^([A-Z0-9.-]+)_(?:ANALYSIS|FY20\d{2}|20\d{2}|TTM|THESIS)/i);
      if (match) symbol = match[1];
    }

    const symbols = parseSymbolsFromContent(content, filename);
    if (symbol && !symbols.includes(symbol)) {
      symbols.unshift(symbol);
    }

    const excerpt = parseExcerptFromContent(content, filename, symbol);

    const meta: ReportMeta = {
      id: safePath,
      tag,
      filename,
      title,
      symbol,
      symbols,
      period,
      isTtm,
      date: date || stats.mtime.toISOString().slice(0, 10),
      size: stats.size,
      mtime: stats.mtime.toISOString(),
      excerpt,
    };

    return { meta, content };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error(`Error loading report document ${fileId}:`, err);
    }
    return null;
  }
}

/**
 * Retrieves all reports (thesis reports, multi-factor analyst research, and earnings call transcripts)
 * covering the specified symbols.
 */
export async function getReportsBySymbols(
  symbols: string[],
): Promise<Record<string, ReportMeta[]>> {
  const result: Record<string, ReportMeta[]> = {};
  if (!symbols || symbols.length === 0) return result;

  const upperSymbols = [...new Set(symbols.map((s) => s.toUpperCase()))];
  for (const s of upperSymbols) {
    result[s] = [];
  }

  const overview = await getReportsOverview();
  const allReports = [...overview.thesis, ...overview.analyst, ...overview.earnings];

  for (const report of allReports) {
    const reportSyms = new Set(report.symbols.map((s) => s.toUpperCase()));
    if (report.symbol) reportSyms.add(report.symbol.toUpperCase());

    for (const s of upperSymbols) {
      if (reportSyms.has(s)) {
        result[s].push(report);
      }
    }
  }

  // Sort each symbol's reports: thesis first, then analyst tactical reports, then earnings transcripts by date descending
  const tagPriority: Record<ReportTag, number> = {
    thesis: 0,
    analyst: 1,
    earnings: 2,
  };
  for (const s of upperSymbols) {
    result[s].sort((a, b) => {
      if (a.tag !== b.tag) {
        return tagPriority[a.tag] - tagPriority[b.tag];
      }
      return (b.date || b.mtime).localeCompare(a.date || a.mtime);
    });
  }

  return result;
}
