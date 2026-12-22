import * as React from "react";

import { cn } from "~/lib/utils";

const Select = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      data-slot="select"
      className={cn(
        "flex h-8 w-full cursor-pointer appearance-none rounded-lg border border-slate-300/80 bg-white/85 pl-3 pr-8 py-1.5 text-sm text-slate-800 outline-hidden transition-colors hover:border-slate-400/80 hover:bg-white focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/15 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700/80 dark:bg-slate-900/65 dark:text-slate-100 dark:hover:border-slate-600 dark:hover:bg-slate-900/85",
        className,
      )}
      {...props}
    />
  ),
);

Select.displayName = "Select";

export { Select };
