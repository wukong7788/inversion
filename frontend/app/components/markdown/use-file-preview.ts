import { useEffect, useRef, useState } from "react";
import type { PreviewTarget } from "./types";

interface PreviewNavState {
  target: PreviewTarget | null;
  history: PreviewTarget[];
}

export interface UseFilePreviewResult {
  previewTarget: PreviewTarget | null;
  previewHistory: PreviewTarget[];
  previewContent: string | null;
  isPreviewLoading: boolean;
  previewError: string | null;
  previewCopied: boolean;
  handleOpenPreview: (target: PreviewTarget) => void;
  handleBackPreview: () => void;
  handleClosePreview: () => void;
  handleCopyPreview: () => void;
}

/**
 * Manage modal preview navigation stack, remote file loading, ESC key, and scroll locking.
 */
export function useFilePreview(): UseFilePreviewResult {
  const [navState, setNavState] = useState<PreviewNavState>({ target: null, history: [] });
  const [previewContent, setPreviewContent] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewCopied, setPreviewCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const previewTarget = navState.target;
  const previewHistory = navState.history;

  // Clean up pending copy reset timer on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // When preview target changes, fetch its content
  useEffect(() => {
    if (!previewTarget) {
      setPreviewContent(null);
      setPreviewError(null);
      setIsPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    setIsPreviewLoading(true);
    setPreviewError(null);
    setPreviewContent(null);

    fetch(previewTarget.href, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}: ${res.statusText || "文件读取失败"}`);
        }
        return res.text();
      })
      .then((text) => {
        if (!controller.signal.aborted) {
          setPreviewContent(text);
          setIsPreviewLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          const msg = err instanceof Error ? err.message : "无法加载预览内容";
          setPreviewError(msg);
          setIsPreviewLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [previewTarget]);

  // Handle ESC key and scroll locking for preview modal
  useEffect(() => {
    if (!previewTarget) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setNavState({ target: null, history: [] });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [previewTarget]);

  const handleOpenPreview = (target: PreviewTarget) => {
    setNavState((prev) => {
      if (prev.target && prev.target.href !== target.href) {
        return { target, history: [...prev.history, prev.target] };
      }
      return { target, history: prev.history };
    });
  };

  const handleBackPreview = () => {
    setNavState((prev) => {
      if (prev.history.length === 0) return prev;
      const nextHistory = [...prev.history];
      const prevTarget = nextHistory.pop() ?? null;
      return { target: prevTarget, history: nextHistory };
    });
  };

  const handleClosePreview = () => {
    setNavState({ target: null, history: [] });
  };

  const handleCopyPreview = () => {
    if (!previewContent) return;
    void navigator.clipboard
      .writeText(previewContent)
      .then(() => {
        setPreviewCopied(true);
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current);
        }
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          setPreviewCopied(false);
        }, 2000);
      })
      .catch(() => {});
  };

  return {
    previewTarget,
    previewHistory,
    previewContent,
    isPreviewLoading,
    previewError,
    previewCopied,
    handleOpenPreview,
    handleBackPreview,
    handleClosePreview,
    handleCopyPreview,
  };
}
