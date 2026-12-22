import { useMemo } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { parseMarkdownBlocks } from "./block-parser";
import { MarkdownBlockRenderer } from "./block-renderer";
import { JsonPreviewBody } from "./json-preview-body";
import type { PreviewTarget } from "./types";
import type { UseFilePreviewResult } from "./use-file-preview";

interface FilePreviewModalProps {
  preview: UseFilePreviewResult;
}

/**
 * Modal preview dialog for linked .md and .json evidence files with history navigation.
 */
export function FilePreviewModal({ preview }: FilePreviewModalProps) {
  const {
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
  } = preview;

  const previewBlocks = useMemo(() => {
    if (!previewContent || previewTarget?.type !== "md") return [];
    return parseMarkdownBlocks(previewContent);
  }, [previewContent, previewTarget?.type]);

  if (!previewTarget) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleClosePreview();
        }
      }}
    >
      <div className="relative flex flex-col w-full max-w-4xl max-h-[88vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800 px-5 py-3.5 bg-slate-50/90 dark:bg-slate-950/90 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {previewHistory.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleBackPreview}
                className="h-7 px-2 text-xs text-slate-600 dark:text-slate-300 gap-1 hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0"
                title="返回上一个文件"
              >
                <span>←</span>
                <span className="hidden sm:inline">返回</span>
              </Button>
            )}
            <Badge
              className={cn(
                "font-mono text-[10px] px-1.5 py-0.5 font-bold uppercase shrink-0",
                previewTarget.type === "md"
                  ? "bg-cyan-500/15 text-cyan-700 border-cyan-500/30 dark:bg-cyan-500/20 dark:text-cyan-300 dark:border-cyan-500/40"
                  : "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40",
              )}
            >
              {previewTarget.type === "md" ? "📄 MD 预览" : "{ } JSON 预览"}
            </Badge>
            <div className="min-w-0">
              <h3
                id="preview-modal-title"
                className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate"
              >
                {previewTarget.title}
              </h3>
              <p
                className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate"
                title={previewTarget.rawHref}
              >
                {previewTarget.rawHref}
              </p>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex items-center gap-2 shrink-0 ml-3">
            {previewContent && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyPreview}
                className="h-7 text-xs px-2.5 gap-1 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800"
              >
                {previewCopied ? "已复制 ✓" : "复制内容"}
              </Button>
            )}

            <a
              href={previewTarget.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
              title="在新窗口打开原始文件"
            >
              <span>新窗口</span>
              <span className="text-[11px]">↗</span>
            </a>

            {/* Close Button with prominent icon and text */}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClosePreview}
              className="h-7 px-2.5 gap-1.5 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 font-medium"
              aria-label="关闭预览"
              title="关闭预览 (Esc)"
            >
              <span className="text-sm font-semibold leading-none">✕</span>
              <span className="text-xs">关闭</span>
            </Button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-auto p-5 bg-slate-50/40 dark:bg-slate-950/40">
          {isPreviewLoading && (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400 dark:text-slate-500">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-cyan-500 border-t-transparent mb-3" />
              <p className="text-xs font-medium">正在读取文件内容...</p>
            </div>
          )}

          {previewError && (
            <div className="p-4 rounded-xl border border-rose-300/60 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 text-xs space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                <span>⚠️</span>
                <span>无法加载预览内容</span>
              </div>
              <p className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                {previewError}
              </p>
              <div className="pt-2">
                <a
                  href={previewTarget.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-rose-900 dark:hover:text-rose-200 font-medium"
                >
                  尝试在新标签页中直接打开 ↗
                </a>
              </div>
            </div>
          )}

          {!isPreviewLoading &&
            !previewError &&
            previewContent !== null &&
            (previewTarget.type === "json" ? (
              <JsonPreviewBody rawJson={previewContent} />
            ) : (
              <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed max-w-none">
                <MarkdownBlockRenderer blocks={previewBlocks} onPreviewLink={handleOpenPreview} />
              </div>
            ))}
        </div>

        {/* Modal Footer with Close Button */}
        <div className="flex items-center justify-between border-t border-slate-200/80 dark:border-slate-800 px-5 py-2.5 bg-slate-50/90 dark:bg-slate-950/90 shrink-0 text-xs">
          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
            {previewContent ? `${(previewContent.length / 1024).toFixed(1)} KB` : ""}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClosePreview}
            className="h-7 text-xs px-3"
          >
            关闭
          </Button>
        </div>
      </div>
    </div>
  );
}

export type { PreviewTarget };
