import { useMemo, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { parseMarkdownBlocks } from "./markdown/block-parser";
import { MarkdownBlockRenderer, MarkdownBody } from "./markdown/block-renderer";
import { FilePreviewModal } from "./markdown/file-preview-modal";
import { renderInline } from "./markdown/inline-renderer";
import { parseMathFormula } from "./markdown/math-parser";
import type {
  MarkdownBlock,
  MarkdownListItem,
  MarkdownViewerProps,
  PreviewTarget,
} from "./markdown/types";
import { useFilePreview } from "./markdown/use-file-preview";

export type { MarkdownBlock, MarkdownListItem, MarkdownViewerProps, PreviewTarget };
export { MarkdownBlockRenderer, MarkdownBody, parseMarkdownBlocks, parseMathFormula, renderInline };

/**
 * Full-page Markdown document viewer with toolbar, raw/rendered toggle, and file preview modal.
 */
export function MarkdownViewer({
  content,
  title,
  date,
  className,
  isExpanded = false,
  onToggleExpand,
  onBack,
  backLabel,
}: MarkdownViewerProps) {
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");
  const preview = useFilePreview();

  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  const handleCopy = () => {
    void navigator.clipboard
      .writeText(content)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  };

  return (
    <div className={cn("flex flex-col h-full", className)}>
      {/* Document Reader Toolbar */}
      <div
        className="flex items-center justify-between border-b px-6 py-3 shrink-0 bg-white/40 dark:bg-slate-900/40 backdrop-blur-md"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onBack}
              className="h-7 px-2.5 gap-1.5 rounded-lg border-slate-200/80 bg-white/70 text-xs font-medium text-slate-700 hover:bg-white hover:text-cyan-600 hover:border-cyan-400 dark:border-slate-700/80 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-cyan-400 dark:hover:border-cyan-500/40 shrink-0 shadow-2xs transition-all cursor-pointer"
              title="返回之前的页面"
            >
              <span className="text-xs font-bold leading-none">←</span>
              <span>{backLabel || "返回"}</span>
            </Button>
          )}
          <Badge
            variant="outline"
            className="shrink-0 font-mono text-[11px] border-cyan-300/60 text-cyan-700 dark:text-cyan-300"
          >
            MARKDOWN
          </Badge>
          {date && (
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
              {date}
            </span>
          )}
          {title && (
            <span className="truncate text-xs font-medium text-slate-600 dark:text-slate-300">
              {title}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-800">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setViewMode("rendered")}
              className={cn(
                "h-7 px-2.5 text-xs font-medium rounded-md transition-colors",
                viewMode === "rendered"
                  ? "bg-cyan-50 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300 font-semibold shadow-xs"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-900",
              )}
            >
              渲染预览
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setViewMode("raw")}
              className={cn(
                "h-7 px-2.5 text-xs font-medium rounded-md transition-colors",
                viewMode === "raw"
                  ? "bg-cyan-50 text-cyan-700 dark:bg-cyan-500/20 dark:text-cyan-300 font-semibold shadow-xs"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-900",
              )}
            >
              源码
            </Button>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopy}
            className="h-8 gap-1.5 rounded-lg border-slate-200/80 bg-white/50 text-xs text-slate-600 hover:bg-white hover:text-slate-900 dark:border-slate-700/80 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            {copied ? "已复制 ✓" : "复制报告"}
          </Button>

          {onToggleExpand && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onToggleExpand}
              className={cn(
                "h-8 gap-1.5 rounded-lg text-xs transition-colors",
                isExpanded
                  ? "border-cyan-400 bg-cyan-50/90 text-cyan-700 dark:border-cyan-500/50 dark:bg-cyan-500/20 dark:text-cyan-300 font-semibold shadow-xs"
                  : "border-slate-200/80 bg-white/50 text-slate-600 hover:bg-white hover:text-slate-900 dark:border-slate-700/80 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white",
              )}
              title={
                isExpanded
                  ? "收起分栏，恢复侧边栏与目录 (Esc)"
                  : "展开全宽，隐藏侧边栏与目录以完整查看表格"
              }
            >
              <span>{isExpanded ? "⇤ 收起分栏" : "⤢ 全宽展开"}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div
        className={cn(
          "flex-1 overflow-y-auto transition-all",
          isExpanded ? "px-3 py-4 sm:px-5 lg:px-6" : "px-6 py-6 lg:px-10",
        )}
      >
        {viewMode === "raw" ? (
          <pre className="font-mono text-xs leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap select-all rounded-xl border border-slate-200/80 bg-white/60 p-5 dark:border-slate-800 dark:bg-slate-950/60">
            {content}
          </pre>
        ) : (
          <div
            className={cn(
              "space-y-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300 transition-all",
              isExpanded ? "w-full max-w-none" : "max-w-4xl mx-auto",
            )}
          >
            <MarkdownBlockRenderer blocks={blocks} onPreviewLink={preview.handleOpenPreview} />
          </div>
        )}
      </div>

      {/* Modal Preview Dialog for .md and .json files */}
      <FilePreviewModal preview={preview} />
    </div>
  );
}
