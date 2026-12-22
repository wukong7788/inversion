import { formatSingleLineQuotePreview, type MessageQuote } from "~/utils/agent-quote";

interface ComposerQuotePillProps {
  quote: MessageQuote;
  onRemove: () => void;
}

/**
 * Compact inline quote pill shown inside the chat composer; reveals full text on hover.
 */
export function ComposerQuotePill({ quote, onRemove }: ComposerQuotePillProps) {
  const compactPreview = formatSingleLineQuotePreview(quote.text);

  return (
    <div
      data-testid="composer-quote-pill"
      className="group/quote relative mt-0.5 inline-flex max-w-full shrink-0 items-center"
    >
      <div className="inline-flex max-w-[260px] items-center gap-1.5 rounded-md bg-slate-200/80 px-2 py-0.5 text-xs leading-5 text-slate-800 transition-colors hover:bg-slate-200 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90">
        <span
          tabIndex={0}
          className="inline-flex min-w-0 items-center gap-1.5 rounded-xs outline-hidden focus-visible:ring-1 focus-visible:ring-cyan-500"
        >
          <span
            aria-hidden="true"
            className="shrink-0 font-serif text-xs font-bold leading-none text-slate-600 dark:text-slate-300"
          >
            “
          </span>
          <span className="truncate font-medium">{compactPreview}</span>
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="hidden shrink-0 items-center justify-center rounded-xs px-0.5 text-[10px] text-slate-500 hover:text-slate-900 group-hover/quote:inline-flex group-focus-within/quote:inline-flex focus-visible:outline-1 focus-visible:outline-cyan-500 dark:text-slate-400 dark:hover:text-white cursor-pointer"
          title="取消引用 (Backspace / Esc)"
          aria-label="取消引用"
        >
          ✕
        </button>
      </div>

      {/* Detailed quote popover shown only on hover or keyboard focus */}
      <div
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-0 z-50 hidden w-max max-w-md pb-2 group-hover/quote:block group-focus-within/quote:block"
      >
        <div className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-700 shadow-lg dark:border-slate-700/80 dark:bg-slate-900 dark:text-slate-200">
          {quote.text}
        </div>
      </div>
    </div>
  );
}
