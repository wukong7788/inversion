import { useEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { copyTextToClipboard } from "~/utils/clipboard";

interface MessageCopyButtonProps {
  text: string;
  tone?: "assistant" | "user";
  className?: string;
}

export function MessageCopyButton({ text, tone = "assistant", className }: MessageCopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  if (!text) return null;

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopied(true);
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = setTimeout(() => {
      setCopied(false);
    }, 2000);
  };

  const toneClass =
    tone === "user"
      ? "text-white/80 hover:bg-white/15 hover:text-white"
      : "text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-200";

  return (
    <button
      type="button"
      onClick={() => {
        void handleCopy();
      }}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors cursor-pointer",
        toneClass,
        className,
      )}
      title="复制内容"
      aria-label="复制内容"
    >
      {copied ? (
        <>
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            className={cn("h-3 w-3", tone === "user" ? "text-white" : "text-emerald-500")}
            aria-hidden="true"
          >
            <path d="M3.5 8.5 6.5 11.5 12.5 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span
            className={
              tone === "user" ? "text-white font-medium" : "text-emerald-600 dark:text-emerald-400"
            }
          >
            已复制
          </span>
        </>
      ) : (
        <>
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            className="h-3 w-3"
            aria-hidden="true"
          >
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
            <path d="M10.5 5.5V3.75A1.25 1.25 0 0 0 9.25 2.5H3.75A1.25 1.25 0 0 0 2.5 3.75v5.5A1.25 1.25 0 0 0 3.75 10.5H5.5" />
          </svg>
          <span>复制</span>
        </>
      )}
    </button>
  );
}
