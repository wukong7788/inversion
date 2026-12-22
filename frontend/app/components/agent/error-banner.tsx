import { Button } from "~/components/ui/button";

interface ErrorBannerProps {
  message: string;
  onDismiss: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="mx-auto w-full max-w-4xl flex items-center justify-between gap-3 rounded-2xl border border-rose-200/80 bg-rose-50/80 px-4 py-2.5 text-xs text-rose-700 backdrop-blur-xs dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="size-1.5 rounded-full bg-rose-500 shrink-0" />
        <span className="font-mono break-words">{message}</span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onDismiss}
        aria-label="关闭错误提示"
        className="h-6 px-2 text-xs text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 shrink-0"
      >
        ✕
      </Button>
    </div>
  );
}
