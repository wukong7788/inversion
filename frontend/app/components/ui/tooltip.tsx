import type { ReactNode } from "react";
import { useId } from "react";
import { cn } from "~/lib/utils";

export function Tooltip({
  children,
  content,
  className,
}: {
  children: ReactNode;
  content: ReactNode;
  className?: string;
}) {
  const tooltipId = useId();
  return (
    <span className="group relative inline-flex">
      <span aria-describedby={tooltipId}>{children}</span>
      <span
        id={tooltipId}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute top-full left-0 z-50 mt-2 w-80 rounded-lg border border-slate-200/90 bg-white px-3 py-2 text-xs leading-relaxed font-normal text-slate-600 opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 whitespace-pre-line",
          className,
        )}
      >
        {content}
      </span>
    </span>
  );
}
