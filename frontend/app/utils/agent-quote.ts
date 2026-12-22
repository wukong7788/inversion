export type QuoteRole = "assistant" | "user";

export interface MessageQuote {
  text: string;
  role: QuoteRole;
}

export interface QuoteSection {
  id: string;
  quote: MessageQuote | null;
  comment: string;
}

export interface QuotedMessageSegment {
  quote: string | null;
  body: string;
}

/**
 * Normalizes user-selected or copied message text for quoting.
 */
export function normalizeQuotedText(rawText: string): string {
  return rawText
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Collapses multiline whitespace into a single compact line for the inline composer quote pill.
 */
export function formatSingleLineQuotePreview(rawText: string): string {
  return normalizeQuotedText(rawText).replace(/\s+/g, " ").trim();
}

/**
 * Returns true when Backspace at the start of the composer input should remove the active quote pill.
 */
export function shouldRemoveQuoteOnBackspace(
  selectionStart: number | null,
  selectionEnd: number | null,
): boolean {
  return selectionStart === 0 && selectionEnd === 0;
}

/**
 * Returns true when the composer contains at least one non-empty comment to send alongside any quotes.
 */
export function hasSendableQuoteSections(sections: QuoteSection[]): boolean {
  return sections.some((sec) => Boolean(sec.comment.trim()));
}

/**
 * Purely computes the next composer sections and focused section ID when applying a new quote.
 */
export function applyQuoteToSections(
  sections: QuoteSection[],
  activeSectionId: string,
  quote: MessageQuote,
  createId: () => string,
): { nextSections: QuoteSection[]; targetId: string } {
  if (sections.length === 1 && !sections[0].quote && !sections[0].comment.trim()) {
    return {
      nextSections: [{ ...sections[0], quote }],
      targetId: sections[0].id,
    };
  }
  const activeIdx = sections.findIndex((s) => s.id === activeSectionId);
  if (activeIdx !== -1 && !sections[activeIdx].quote && !sections[activeIdx].comment.trim()) {
    return {
      nextSections: sections.map((s, idx) => (idx === activeIdx ? { ...s, quote } : s)),
      targetId: sections[activeIdx].id,
    };
  }
  const newSec: QuoteSection = {
    id: createId(),
    quote,
    comment: "",
  };
  return {
    nextSections: [...sections, newSec],
    targetId: newSec.id,
  };
}

/**
 * Purely removes the quote (or prunes an empty secondary section) and chooses the next section to focus.
 */
export function removeQuoteFromSections(
  sections: QuoteSection[],
  sectionId: string,
): { nextSections: QuoteSection[]; focusTargetId: string | null } {
  const target = sections.find((s) => s.id === sectionId);
  if (!target) {
    return { nextSections: sections, focusTargetId: null };
  }
  if (sections.length > 1 && !target.comment.trim()) {
    const filtered = sections.filter((s) => s.id !== sectionId);
    const nextActive = filtered[filtered.length - 1] ?? null;
    return {
      nextSections: filtered,
      focusTargetId: nextActive ? nextActive.id : null,
    };
  }
  return {
    nextSections: sections.map((s) => (s.id === sectionId ? { ...s, quote: null } : s)),
    focusTargetId: sectionId,
  };
}

/**
 * Formats multiple quote sections into a standard Markdown blockquote + comment sequence.
 */
export function formatMessageWithQuoteSections(sections: QuoteSection[]): string {
  const chunks: string[] = [];
  for (const sec of sections) {
    const trimmedComment = sec.comment.trim();
    if (sec.quote) {
      const normalizedQuote = normalizeQuotedText(sec.quote.text);
      if (normalizedQuote) {
        const quotedLines = normalizedQuote
          .split("\n")
          .map((line) => (line ? `> ${line}` : ">"))
          .join("\n");
        if (trimmedComment) {
          chunks.push(`${quotedLines}\n\n${trimmedComment}`);
        } else {
          chunks.push(quotedLines);
        }
        continue;
      }
    }
    if (trimmedComment) {
      chunks.push(trimmedComment);
    }
  }
  return chunks.join("\n\n").trim();
}

/**
 * Formats an outgoing follow-up prompt with a Markdown blockquote prefix when a quote is active.
 * Supports either legacy single MessageQuote or multiple QuoteSection[] items.
 */
export function formatMessageWithQuote(
  question: string,
  quote: MessageQuote | null | QuoteSection[],
): string {
  if (Array.isArray(quote)) {
    return formatMessageWithQuoteSections(quote);
  }

  const trimmedQuestion = question.trim();
  if (!trimmedQuestion) return "";
  if (!quote) return trimmedQuestion;

  const normalizedQuote = normalizeQuotedText(quote.text);
  if (!normalizedQuote) return trimmedQuestion;

  const quotedLines = normalizedQuote
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");

  return `${quotedLines}\n\n${trimmedQuestion}`;
}

/**
 * Parses user message content into structured segments of quote blocks and their following comments.
 */
export function parseQuotedUserMessageSegments(content: string): QuotedMessageSegment[] {
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  const segments: QuotedMessageSegment[] = [];
  let i = 0;

  while (i < lines.length) {
    if (lines[i].startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      while (i < lines.length && lines[i].trim() === "") {
        i++;
      }
      const bodyLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith(">")) {
        bodyLines.push(lines[i]);
        i++;
      }
      const quoteText = quoteLines.join("\n").trim();
      const bodyText = bodyLines.join("\n").trim();

      if (quoteText) {
        segments.push({
          quote: quoteText,
          body: bodyText,
        });
      }
    } else {
      const bodyLines: string[] = [];
      while (i < lines.length && !lines[i].startsWith(">")) {
        bodyLines.push(lines[i]);
        i++;
      }
      const bodyText = bodyLines.join("\n").trim();
      if (bodyText) {
        segments.push({
          quote: null,
          body: bodyText,
        });
      }
    }
  }

  if (segments.length === 0) {
    return [{ quote: null, body: content }];
  }

  // Preserve standalone quote without follow-up body as a plain message
  if (segments.length === 1 && segments[0].quote && !segments[0].body) {
    return [{ quote: null, body: content }];
  }

  return segments;
}

/**
 * Extracts a leading quoted excerpt (`> ...`) and the follow-up question body from a user message.
 */
export function parseQuotedUserMessage(content: string): { quote: string | null; body: string } {
  const segments = parseQuotedUserMessageSegments(content);
  if (segments.length === 0) {
    return { quote: null, body: content };
  }
  if (segments.length === 1) {
    return segments[0];
  }

  const firstWithQuote = segments.find((s) => Boolean(s.quote));
  if (firstWithQuote) {
    return {
      quote: firstWithQuote.quote,
      body: segments
        .map((s) =>
          s === firstWithQuote ? s.body : s.quote ? `> ${s.quote}\n\n${s.body}` : s.body,
        )
        .filter(Boolean)
        .join("\n\n"),
    };
  }

  return { quote: null, body: content };
}
