import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeQuotedText, type QuoteRole } from "~/utils/agent-quote";

export interface SelectionQuoteState {
  text: string;
  role: QuoteRole;
  top: number;
  left: number;
}

/**
 * Tracks text selection inside the message scroll container and positions
 * the floating "引用追问" quote trigger relative to the chat pane.
 */
export function useAgentSelectionQuote() {
  const chatPaneRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const isSelectingMessageRef = useRef(false);
  const [selectionQuote, setSelectionQuote] = useState<SelectionQuoteState | null>(null);

  const clearSelectionQuote = useCallback(() => {
    setSelectionQuote(null);
  }, []);

  const startMessageSelection = useCallback(() => {
    isSelectingMessageRef.current = true;
    setSelectionQuote(null);
  }, []);

  const refreshSelectionQuote = useCallback(() => {
    if (typeof window === "undefined") return;
    const scrollEl = scrollRef.current;
    const paneEl = chatPaneRef.current;
    if (!scrollEl || !paneEl) {
      setSelectionQuote(null);
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionQuote(null);
      return;
    }

    const selectedText = normalizeQuotedText(selection.toString());
    if (!selectedText) {
      setSelectionQuote(null);
      return;
    }

    const range = selection.getRangeAt(0);
    if (!scrollEl.contains(range.commonAncestorContainer)) {
      setSelectionQuote(null);
      return;
    }

    const resolveQuotableEl = (node: Node | null): HTMLElement | null => {
      if (!node) return null;
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
      return el?.closest<HTMLElement>("[data-quotable-role]") ?? null;
    };

    const startQuotable = resolveQuotableEl(range.startContainer);
    const endQuotable = resolveQuotableEl(range.endContainer);
    if (!startQuotable || !endQuotable || !scrollEl.contains(startQuotable)) {
      setSelectionQuote(null);
      return;
    }

    const rangeRect = range.getBoundingClientRect();
    if (rangeRect.width === 0 && rangeRect.height === 0) {
      setSelectionQuote(null);
      return;
    }

    const scrollRect = scrollEl.getBoundingClientRect();
    if (rangeRect.bottom < scrollRect.top || rangeRect.top > scrollRect.bottom) {
      setSelectionQuote(null);
      return;
    }

    const paneRect = paneEl.getBoundingClientRect();
    const rawLeft = rangeRect.left + rangeRect.width / 2 - paneRect.left;
    const clampedLeft = Math.max(56, Math.min(paneRect.width - 56, rawLeft));
    const aboveTop = rangeRect.top - paneRect.top - 40;
    const belowTop = rangeRect.bottom - paneRect.top + 8;
    const resolvedTop =
      aboveTop >= 8 ? aboveTop : Math.min(scrollRect.bottom - paneRect.top - 36, belowTop);

    const role: QuoteRole = startQuotable.dataset.quotableRole === "user" ? "user" : "assistant";
    setSelectionQuote((prev) => {
      if (
        prev &&
        prev.text === selectedText &&
        prev.role === role &&
        prev.top === resolvedTop &&
        prev.left === clampedLeft
      ) {
        return prev;
      }
      return {
        text: selectedText,
        role,
        top: resolvedTop,
        left: clampedLeft,
      };
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const scrollEl = scrollRef.current;
    let rafId: number | null = null;

    const handleMouseUp = () => {
      isSelectingMessageRef.current = false;
      requestAnimationFrame(() => {
        refreshSelectionQuote();
      });
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key === "Escape") {
        refreshSelectionQuote();
      }
    };

    const handleSelectionChange = () => {
      if (isSelectingMessageRef.current) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionQuote(null);
      }
    };

    const handleScrollOrResize = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        refreshSelectionQuote();
      });
    };

    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("resize", handleScrollOrResize);
    document.addEventListener("selectionchange", handleSelectionChange);
    scrollEl?.addEventListener("scroll", handleScrollOrResize, { passive: true });

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("resize", handleScrollOrResize);
      document.removeEventListener("selectionchange", handleSelectionChange);
      scrollEl?.removeEventListener("scroll", handleScrollOrResize);
    };
  }, [refreshSelectionQuote]);

  return {
    chatPaneRef,
    scrollRef,
    selectionQuote,
    clearSelectionQuote,
    startMessageSelection,
  };
}
