import { useState } from "react";

interface ThinkingBlockProps {
  thinking: string;
  isRunning?: boolean;
}

export function ThinkingBlock({ thinking, isRunning }: ThinkingBlockProps) {
  const [open, setOpen] = useState(false);
  if (!thinking) return null;

  return (
    <div className="mb-3 border-l-2 border-slate-200/90 dark:border-slate-700/80 pl-3 text-xs">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 py-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isRunning ? (
            <span className="size-1.5 rounded-full bg-cyan-500 animate-pulse shrink-0" />
          ) : (
            <span className="size-1.5 rounded-full bg-slate-300 dark:bg-slate-600 shrink-0" />
          )}
          <span className="font-medium text-xs">
            {isRunning ? "正在推演思考..." : "推演思考过程"}
          </span>
        </div>
        <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
          {open ? "⌄" : "›"}
        </span>
      </button>
      {open ? (
        <div className="mt-1.5 pt-1.5 border-t border-slate-200/50 dark:border-slate-800/50">
          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-h-60 overflow-y-auto">
            {thinking}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
