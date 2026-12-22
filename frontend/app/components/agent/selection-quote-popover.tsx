import type { SelectionQuoteState } from "~/hooks/use-agent-selection-quote";
import type { MessageQuote } from "~/utils/agent-quote";

interface SelectionQuotePopoverProps {
  selectionQuote: SelectionQuoteState | null;
  onApplyQuote: (quote: MessageQuote) => void;
}

/**
 * Floating action button anchored near selected message text to quote and follow up.
 */
export function SelectionQuotePopover({
  selectionQuote,
  onApplyQuote,
}: SelectionQuotePopoverProps) {
  if (!selectionQuote) return null;

  return (
    <div
      className="pointer-events-auto absolute z-40 -translate-x-1/2"
      style={{ top: selectionQuote.top, left: selectionQuote.left }}
    >
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onApplyQuote({ text: selectionQuote.text, role: selectionQuote.role })}
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-100 shadow-lg backdrop-blur-md hover:border-cyan-400/70 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors cursor-pointer"
        title="引用选中内容继续追问"
      >
        <span className="text-cyan-500 font-serif leading-none">❝</span>
        <span>引用追问</span>
      </button>
    </div>
  );
}
