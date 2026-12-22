import { cn } from "~/lib/utils";

const DOT_TONES = {
  ok: "bg-emerald-500",
  stale: "bg-amber-500",
  bad: "bg-rose-500",
  pending: "bg-slate-400",
} as const;

const TEXT_TONES = {
  ok: "text-emerald-700 dark:text-emerald-300",
  stale: "text-amber-700 dark:text-amber-300",
  bad: "text-rose-700 dark:text-rose-300",
  pending: "text-slate-500 dark:text-slate-400",
} as const;

export function StatusBadge({
  status,
  label,
}: {
  status: "ok" | "stale" | "bad" | "pending";
  label: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-xs font-medium",
        TEXT_TONES[status],
      )}
    >
      <span className={cn("size-1.5 rounded-full", DOT_TONES[status])} />
      <span>{label}</span>
    </span>
  );
}
