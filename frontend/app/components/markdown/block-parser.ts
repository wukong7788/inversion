import type {
  MarkdownAlertType,
  MarkdownBlock,
  MarkdownList,
  MarkdownListItem,
  MarkdownTableAlign,
} from "./types";

function parseTableRow(line: string): string[] {
  const content = line.replace(/^\||\|$/g, "");
  return content.split("|").map((cell) => cell.trim());
}

function parseTableAligns(line: string, targetCount: number): MarkdownTableAlign[] {
  const cells = parseTableRow(line);
  return Array.from({ length: targetCount }, (_, index) => {
    const raw = cells[index] || "";
    const left = raw.startsWith(":");
    const right = raw.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  isListOrdered: boolean,
): { block: MarkdownBlock | null; nextIndex: number } {
  const items: MarkdownListItem[] = [];
  const line = lines[startIndex];
  const trimmed = line.trim();
  const baseIndent = line.match(/^(\s*)/)?.[1].length ?? 0;
  let startNum = 1;
  if (isListOrdered) {
    const m = trimmed.match(/^(\d+)\.\s+(.*)$/);
    if (m) startNum = Number.parseInt(m[1], 10);
  }

  let i = startIndex;
  let currentItem: MarkdownListItem | null = null;
  const levels: { indent: number; list: MarkdownList; item: MarkdownListItem }[] = [];
  function trimLevels(indent: number) {
    while (levels.length && levels[levels.length - 1].indent > indent) levels.pop();
  }

  while (i < lines.length) {
    const rawLine = lines[i];
    const lineTrimmed = rawLine.trim();
    const indent = rawLine.match(/^(\s*)/)?.[1].length ?? 0;
    const isIndentedSub = currentItem !== null && indent >= baseIndent + 2;

    // If line is empty, look ahead to see if list continues
    if (!lineTrimmed) {
      let nextIdx = i + 1;
      while (nextIdx < lines.length && !lines[nextIdx].trim()) {
        nextIdx++;
      }
      if (nextIdx < lines.length) {
        const nextTrimmed = lines[nextIdx].trim();
        const nextRaw = lines[nextIdx];
        const nextIndent = nextRaw.match(/^(\s*)/)?.[1].length ?? 0;
        const continuesList = isListOrdered
          ? (/^\d+\.\s+/.test(nextTrimmed) && nextIndent <= baseIndent + 1) ||
            (/^(?:[-*+]|\d+\.)\s+/.test(nextTrimmed) && nextIndent >= baseIndent + 2)
          : (/^[-*+]\s+/.test(nextTrimmed) && nextIndent <= baseIndent + 1) ||
            (/^(?:[-*+]|\d+\.)\s+/.test(nextTrimmed) && nextIndent >= baseIndent + 2);
        if (continuesList) {
          i = nextIdx;
          continue;
        }
      }
      break;
    }

    // Check if line starts a major block that terminates the list
    if (
      lineTrimmed.startsWith("#") ||
      lineTrimmed.startsWith("```") ||
      lineTrimmed.startsWith(">") ||
      lineTrimmed.startsWith("$$") ||
      /^(?:---|\*\*\*|___)$/.test(lineTrimmed) ||
      (lineTrimmed.startsWith("|") && /\|.*\|/.test(lineTrimmed))
    ) {
      break;
    }

    // Ordered list item: e.g. "1. ..." or "2. ..."
    if (isListOrdered) {
      const ordMatch = lineTrimmed.match(/^\d+\.\s+(.*)$/);
      if (ordMatch && !isIndentedSub) {
        if (currentItem) items.push(currentItem);
        currentItem = { text: ordMatch[1] };
        levels.length = 0;
        i++;
        continue;
      }
    }

    // Unordered list item: e.g. "- ..." or "* ..."
    if (!isListOrdered) {
      const unordMatch = lineTrimmed.match(/^[-*+]\s+(.*)$/);
      if (unordMatch && !isIndentedSub) {
        if (currentItem) items.push(currentItem);
        currentItem = { text: unordMatch[1] };
        levels.length = 0;
        i++;
        continue;
      }
    }

    const child = lineTrimmed.match(/^(?:(\d+)\.|[-*+])\s+(.*)$/);
    if (child && currentItem && (isIndentedSub || isListOrdered)) {
      const childIndent = Math.max(indent, baseIndent + 2);
      trimLevels(childIndent);
      const previous = levels.at(-1);
      const sibling = previous?.indent === childIndent;
      const ordered = child[1] !== undefined;
      const item: MarkdownListItem = { text: child[2] };
      if (sibling && previous.list.ordered === ordered) {
        previous.list.items.push(item);
        previous.item = item;
      } else {
        if (sibling) levels.pop();
        const parent = levels.at(-1)?.item ?? currentItem;
        const start = ordered ? Number.parseInt(child[1], 10) : undefined;
        const list = { ordered, start, items: [item] };
        (parent.sublists ??= []).push(list);
        levels.push({ indent: childIndent, list, item });
      }
      i++;
      continue;
    }

    // Indented continuation line under current item or sub-item
    if (isIndentedSub && currentItem) {
      trimLevels(indent);
      const item = levels.at(-1)?.item ?? currentItem;
      item.text += " " + lineTrimmed;
      i++;
      continue;
    }

    break;
  }

  if (currentItem) {
    items.push(currentItem);
  }

  if (items.length === 0) {
    return { block: null, nextIndex: i };
  }

  return {
    block: {
      type: "list",
      ordered: isListOrdered,
      start: isListOrdered ? startNum : undefined,
      items,
    },
    nextIndex: i,
  };
}

/**
 * Parse raw Markdown text into structured block nodes.
 */
export function parseMarkdownBlocks(rawContent: string): MarkdownBlock[] {
  const lines = rawContent.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const iterStart = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 0.5 HTML Comments (<!-- ... -->)
    if (trimmed.startsWith("<!--")) {
      const endIdx = line.indexOf("-->");
      if (endIdx !== -1) {
        const after = line.slice(endIdx + 3).trim();
        if (after) {
          lines[i] = after;
        } else {
          i++;
        }
        continue;
      }
      i++;
      while (i < lines.length && !lines[i].includes("-->")) {
        i++;
      }
      if (i < lines.length) {
        const closeIdx = lines[i].indexOf("-->");
        const after = lines[i].slice(closeIdx + 3).trim();
        if (after) {
          lines[i] = after;
        } else {
          i++;
        }
      }
      continue;
    }

    // 1. Horizontal Rule (---, ***, ___)
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 2. Headings (# Heading)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        text: headingMatch[2],
      });
      i++;
      continue;
    }

    // 3. Fenced Code Block (```lang)
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      let closed = false;
      if (i < lines.length && lines[i].trim().startsWith("```")) {
        closed = true;
        i++; // skip closing ```
      }
      blocks.push({
        type: "code",
        lang,
        code: codeLines.join("\n"),
        closed,
      });
      continue;
    }

    // 3.5 Fenced Block Math ($$...$$)
    if (trimmed.startsWith("$$")) {
      if (trimmed.endsWith("$$") && trimmed.length > 4) {
        blocks.push({
          type: "blockMath",
          math: trimmed.slice(2, -2).trim(),
        });
        i++;
        continue;
      }
      i++;
      const mathLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("$$")) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith("$$")) {
        i++;
      }
      blocks.push({
        type: "blockMath",
        math: mathLines.join("\n").trim(),
      });
      continue;
    }

    // 4. Alert Block (> [!TYPE])
    const alertMatch = trimmed.match(/^>\s*\[!(IMPORTANT|NOTE|WARNING|TIP|CAUTION)\]\s*$/i);
    if (alertMatch) {
      const alertType = alertMatch[1].toUpperCase() as MarkdownAlertType;
      i++;
      const alertLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        const cleaned = lines[i].trim().replace(/^>\s?/, "");
        alertLines.push(cleaned);
        i++;
      }
      blocks.push({
        type: "alert",
        alertType,
        lines: alertLines,
      });
      continue;
    }

    // 5. Standard Blockquote (> quote)
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({
        type: "blockquote",
        lines: quoteLines,
      });
      continue;
    }

    // 6. Markdown Table (| header | header |)
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const headers = parseTableRow(trimmed);
      i++;

      // Check for separator row (e.g. |---|:---:|---:|)
      if (
        i < lines.length &&
        lines[i].trim().startsWith("|") &&
        /^[|:\-\s]+$/.test(lines[i].trim())
      ) {
        const aligns = parseTableAligns(lines[i].trim(), headers.length);
        i++;

        const rows: string[][] = [];
        while (
          i < lines.length &&
          lines[i].trim().startsWith("|") &&
          lines[i].trim().endsWith("|")
        ) {
          rows.push(parseTableRow(lines[i].trim()));
          i++;
        }

        blocks.push({
          type: "table",
          headers,
          aligns,
          rows,
        });
        continue;
      } else {
        // Not a valid table separator, roll back header to paragraph
        blocks.push({ type: "paragraph", text: trimmed });
        continue;
      }
    }

    // 7. Unordered / Ordered Lists
    const isUnordered = /^[-*+]\s+/.test(trimmed);
    const isOrdered = /^\d+\.\s+/.test(trimmed);
    if (isUnordered || isOrdered) {
      const { block, nextIndex } = parseListBlock(lines, i, isOrdered);
      i = nextIndex;
      if (block) {
        blocks.push(block);
      }
      if (i > iterStart) {
        continue;
      }
    }

    // 8. Regular Paragraph (accumulate consecutive text lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("|") &&
      !/^(?:---|\*\*\*|___)$/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith("<!--")
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const paraText = paraLines.join(" ");
    if (paraText.replace(/<!--[\s\S]*?-->/g, "").trim().length > 0) {
      blocks.push({
        type: "paragraph",
        text: paraText,
      });
    }
    // Defensive progress guarantee so unexpected input never stalls the renderer.
    if (i <= iterStart) {
      i = iterStart + 1;
    }
  }

  return blocks;
}
