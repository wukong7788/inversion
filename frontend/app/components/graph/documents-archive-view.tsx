import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { MarkdownViewer } from "~/components/markdown-viewer";
import { Button } from "~/components/ui/button";
import { SearchIcon } from "~/components/ui/icons";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import type { ReportMeta, ReportTag, ReportsOverview } from "~/utils/reports.server";

const reportTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function DocumentsArchiveView({
  tag,
  initialSymbol,
  selectedFileId,
  currentDoc,
  overview,
  onTagChange,
}: {
  tag: ReportTag;
  initialSymbol: string;
  selectedFileId: string | null;
  currentDoc: { meta: ReportMeta; content: string } | null;
  overview: ReportsOverview;
  onTagChange: (nextTag: ReportTag) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState<string>(initialSymbol);
  const [typeFilter, setTypeFilter] = useState<"all" | "ttm" | "quarterly">("all");
  const [mobileView, setMobileView] = useState<"list" | "reader">("reader");

  useEffect(() => {
    setSelectedSymbol(initialSymbol);
  }, [initialSymbol]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isExpanded) {
        setIsExpanded(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isExpanded]);

  const activeReports =
    tag === "thesis" ? overview.thesis : tag === "analyst" ? overview.analyst : overview.earnings;

  const filteredReports = useMemo(() => {
    return activeReports.filter((item: ReportMeta) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matches =
          item.title.toLowerCase().includes(q) ||
          item.symbol?.toLowerCase().includes(q) ||
          item.symbols?.some((s: string) => s.toLowerCase().includes(q)) ||
          item.period?.toLowerCase().includes(q) ||
          item.filename.toLowerCase().includes(q);
        if (!matches) return false;
      }
      if ((tag === "thesis" || tag === "earnings") && selectedSymbol !== "ALL") {
        if (item.symbol !== selectedSymbol) return false;
      }
      if (tag === "earnings") {
        if (typeFilter === "ttm" && !item.isTtm) return false;
        if (typeFilter === "quarterly" && item.isTtm) return false;
      }
      return true;
    });
  }, [activeReports, searchQuery, selectedSymbol, typeFilter, tag]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-2.5 shrink-0"
        style={{ borderColor: "var(--shell-border)" }}
      >
        <Tabs value={tag} onValueChange={(v) => onTagChange(v as ReportTag)}>
          <TabsList className="h-8">
            <TabsTrigger value="thesis" className="gap-1.5 px-3 py-1 text-xs">
              <span>Thesis 汇总</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {overview.thesis.length}
              </span>
            </TabsTrigger>
            <TabsTrigger value="analyst" className="gap-1.5 px-3 py-1 text-xs">
              <span>Analyst 对比</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {overview.analyst.length}
              </span>
            </TabsTrigger>
            <TabsTrigger value="earnings" className="gap-1.5 px-3 py-1 text-xs">
              <span>Earnings 纪要</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                {overview.earnings.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex lg:hidden">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setMobileView(mobileView === "list" ? "reader" : "list")}
            className="h-8 px-3 text-xs"
          >
            {mobileView === "list" ? "查看详情 →" : "← 返回列表"}
          </Button>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <div
          className={cn(
            "w-full lg:w-96 flex flex-col border-r shrink-0 overflow-hidden bg-white/50 dark:bg-slate-900/40",
            isExpanded ? "hidden" : mobileView === "reader" ? "hidden lg:flex" : "flex",
          )}
          style={{ borderColor: "var(--shell-border)" }}
        >
          <div
            className="p-3.5 border-b space-y-2.5 shrink-0"
            style={{ borderColor: "var(--shell-border)" }}
          >
            <div className="relative">
              <Input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索报告标题、代码或周期..."
                className="h-8 pl-8 text-xs bg-white/60 dark:bg-slate-900/60"
              />
              <SearchIcon
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
            </div>

            {(tag === "thesis" || tag === "earnings") && (
              <div className="flex items-center gap-2">
                <Select
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="h-7 text-xs flex-1 font-mono"
                >
                  <option value="ALL">全部标的 ({overview.availableSymbols.length})</option>
                  {overview.availableSymbols.map((sym) => (
                    <option key={sym} value={sym}>
                      {sym}
                    </option>
                  ))}
                </Select>
                {tag === "earnings" && (
                  <div className="flex rounded-lg border border-slate-200/80 p-0.5 dark:border-slate-800">
                    {(["all", "ttm", "quarterly"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setTypeFilter(mode)}
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer",
                          typeFilter === mode
                            ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300"
                            : "text-slate-500 dark:text-slate-400",
                        )}
                      >
                        {mode === "all" ? "全部" : mode === "ttm" ? "TTM" : "单季"}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/70">
            {filteredReports.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">暂无匹配文档</div>
            ) : (
              filteredReports.map((report) => {
                const isSelected = selectedFileId === report.id;
                return (
                  <Link
                    key={report.id}
                    to={`/graph?mode=documents&tag=${report.tag}&file=${encodeURIComponent(report.id)}`}
                    onClick={() => setMobileView("reader")}
                    className={cn(
                      "block w-full text-left px-4 py-3.5 transition-colors",
                      isSelected
                        ? "bg-cyan-50/70 dark:bg-cyan-950/30 border-l-2 border-l-cyan-500"
                        : "hover:bg-slate-50/80 dark:hover:bg-slate-900/50",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                        {report.symbol && (
                          <span className="font-semibold text-cyan-700 dark:text-cyan-300">
                            {report.symbol}
                          </span>
                        )}
                        {report.symbol && report.period && (
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                        )}
                        {report.period && (
                          <span className="text-slate-500 dark:text-slate-400">
                            {report.period}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {reportTimeFormatter.format(new Date(report.mtime))}
                      </span>
                    </div>
                    <h3 className="mt-1 text-xs font-semibold line-clamp-2 text-slate-800 dark:text-slate-100">
                      {report.title}
                    </h3>
                    {report.excerpt && (
                      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {report.excerpt}
                      </p>
                    )}
                  </Link>
                );
              })
            )}
          </div>
        </div>

        <div
          className={cn(
            "flex-1 flex flex-col overflow-hidden bg-white/30 dark:bg-slate-950/30",
            mobileView === "list" ? "hidden lg:flex" : "flex",
          )}
        >
          {currentDoc ? (
            <MarkdownViewer
              content={currentDoc.content}
              title={currentDoc.meta.title}
              date={currentDoc.meta.date}
              className="flex-1 overflow-hidden"
              isExpanded={isExpanded}
              onToggleExpand={() => setIsExpanded(!isExpanded)}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-400">
              选择左侧报告即可查看完整 Markdown 研报与修订历史。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
