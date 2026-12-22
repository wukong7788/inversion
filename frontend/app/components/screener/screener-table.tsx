import { useEffect, useMemo, useState } from "react";
import { flexRender, useTable, type SortingState } from "@tanstack/react-table";
import { Button } from "~/components/ui/button";
import { SearchIcon } from "~/components/ui/icons";
import { Input } from "~/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { cn } from "~/lib/utils";
import type { ScreenerRowData } from "~/utils/screener.server";
import {
  buildScreenerColumns,
  screenerTableFeatures,
  type ScreenerColumnMeta,
  type ScreenerLens,
} from "./screener-columns";

export type { ScreenerLens };

const LENS_OPTIONS: ReadonlyArray<{ id: ScreenerLens; label: string }> = [
  { id: "all", label: "全部" },
  { id: "momentum", label: "动量" },
  { id: "fundamentals", label: "基本面与估值" },
];

function stickyHeaderClasses(sticky: ScreenerColumnMeta["sticky"]): string {
  if (sticky === "star") {
    return "w-12 min-w-12 max-w-12 pl-5 pr-2 sticky left-0 z-20 bg-slate-50 dark:bg-slate-950";
  }
  if (sticky === "symbol") {
    return "min-w-[132px] sticky left-12 z-20 bg-slate-50 dark:bg-slate-950 border-r border-slate-200/70 dark:border-slate-800/70";
  }
  return "";
}

function stickyBodyClasses(sticky: ScreenerColumnMeta["sticky"]): string {
  if (sticky === "star") {
    return "w-12 min-w-12 max-w-12 pl-5 pr-2 sticky left-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-cyan-50 dark:group-hover:bg-slate-800 transition-colors";
  }
  if (sticky === "symbol") {
    return "min-w-[132px] sticky left-12 z-10 bg-white dark:bg-slate-900 group-hover:bg-cyan-50 dark:group-hover:bg-slate-800 transition-colors border-r border-slate-200/70 dark:border-slate-800/70";
  }
  return "";
}

export function ScreenerTable({
  rows,
  starred,
  activeGroup,
  isStarredTab,
  snapshotStatus,
  bridgeAvailable,
  refreshing,
  canRefreshSnapshot,
  busy = false,
  onToggleStarred,
  onAddSymbol,
  onRemoveFromGroup,
  onDeleteGroup,
  onRefreshSnapshot,
}: {
  rows: ScreenerRowData[];
  starred: string[];
  activeGroup: string;
  isStarredTab: boolean;
  snapshotStatus: "ok" | "missing" | "corrupt";
  bridgeAvailable: boolean;
  refreshing: boolean;
  canRefreshSnapshot?: boolean;
  busy?: boolean;
  onToggleStarred: (symbol: string) => void;
  onAddSymbol: (symbol: string) => boolean | void;
  onRemoveFromGroup?: (symbol: string) => void;
  onDeleteGroup?: (group: string) => void;
  onRefreshSnapshot?: () => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "marketCapUsd", desc: true }]);
  const [lens, setLens] = useState<ScreenerLens>("all");
  const [filterQuery, setFilterQuery] = useState("");
  const [symbolInput, setSymbolInput] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
  }, [activeGroup, isStarredTab]);

  const starredSet = useMemo(() => new Set(starred.map((s) => s.toUpperCase())), [starred]);

  const filteredRows = useMemo(() => {
    const clean = filterQuery.trim().toUpperCase();
    if (!clean) return rows;
    return rows.filter((r) => r.symbol.toUpperCase().includes(clean));
  }, [rows, filterQuery]);

  const columns = useMemo(
    () =>
      buildScreenerColumns({
        lens,
        activeGroup,
        isStarredTab,
        busy,
        starredSet,
        onToggleStarred,
        onRemoveFromGroup,
      }),
    [activeGroup, busy, isStarredTab, lens, onRemoveFromGroup, onToggleStarred, starredSet],
  );

  const table = useTable(
    {
      features: screenerTableFeatures,
      data: filteredRows,
      columns,
      state: { sorting },
      onSortingChange: setSorting,
    },
    (state) => ({ sorting: state.sorting }),
  );

  function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = symbolInput.trim().toUpperCase();
    if (!clean) return;
    const accepted = onAddSymbol(clean);
    if (accepted !== false) {
      setSymbolInput("");
    }
  }

  const refreshEnabled = canRefreshSnapshot ?? rows.length > 0;

  return (
    <section
      className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
      style={{ borderColor: "var(--shell-border)" }}
    >
      {/* Row 1: Integrated Toolbar */}
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <SearchIcon
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <Input
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="筛选代码..."
              aria-label="筛选代码"
              className="h-8 w-44 pl-8 pr-7 font-mono text-xs uppercase"
            />
            {filterQuery && (
              <button
                type="button"
                aria-label="清空筛选"
                onClick={() => setFilterQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                ✕
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="切换指标视角"
            className="inline-flex rounded-xl bg-slate-100/90 dark:bg-slate-800/70 p-1 gap-0.5"
          >
            {LENS_OPTIONS.map((opt) => {
              const active = lens === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLens(opt.id)}
                  className={cn(
                    "rounded-lg px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-cyan-300"
                      : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100",
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleAddSubmit} className="flex items-center gap-2">
            <Input
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              placeholder={isStarredTab ? "添加星标 (如 NVDA)" : `添加到 ${activeGroup} (如 AAPL)`}
              aria-label={isStarredTab ? "添加星标代码" : `添加到 ${activeGroup} 代码`}
              className="h-8 w-48 font-mono text-xs uppercase"
              disabled={busy}
            />
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={busy || !symbolInput.trim()}
            >
              添加标的
            </Button>
          </form>

          {!isStarredTab && onDeleteGroup && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={confirmDelete}
              disabled={busy}
              className="text-xs text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-300"
              onClick={() => setConfirmDelete((v) => !v)}
            >
              删除分组
            </Button>
          )}
        </div>
      </div>

      {/* Conditional Row: Calm Inline Delete Confirmation Strip */}
      {!isStarredTab && confirmDelete && onDeleteGroup && (
        <div className="px-5 py-3.5 bg-rose-50/70 dark:bg-rose-950/25 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-slate-800 dark:text-slate-100 leading-relaxed">
            确认永久删除自定义分组「{activeGroup}」（当前包含{" "}
            <span className="font-mono tabular-nums font-semibold">{rows.length}</span>{" "}
            只标的）？此操作不可撤销；标的的星标状态、行情快照及本地研究报告均不受影响。
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false);
                onDeleteGroup(activeGroup);
              }}
              className="border-rose-500/60 bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
            >
              确认删除
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </Button>
          </div>
        </div>
      )}

      {/* Conditional Row: Snapshot Guidance Strip */}
      {(snapshotStatus === "missing" || snapshotStatus === "corrupt") && (
        <div
          className={cn(
            "px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs",
            snapshotStatus === "corrupt"
              ? "bg-rose-500/10 text-rose-800 dark:text-rose-200"
              : "bg-amber-500/10 text-amber-800 dark:text-amber-200",
          )}
        >
          <span>
            {snapshotStatus === "corrupt"
              ? "本地行情快照文件已损坏，请重新刷新以恢复价格与估值指标。"
              : "尚未生成行情与估值快照，当前仅展示自选标的清单。"}
          </span>
          {bridgeAvailable && onRefreshSnapshot ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={refreshing || !refreshEnabled}
              onClick={onRefreshSnapshot}
            >
              {refreshing ? "刷新中..." : "立即刷新行情"}
            </Button>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              纯浏览器预览模式 · 需在桌面端刷新
            </span>
          )}
        </div>
      )}

      {/* Row 2: Institutional Data Table */}
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow
              key={headerGroup.id}
              className="hover:bg-transparent dark:hover:bg-transparent"
            >
              {headerGroup.headers.map((header) => {
                const canSort = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                const meta = header.column.columnDef.meta;
                const isRight = meta?.align === "right";
                const isStarCol = meta?.sticky === "star";
                const ariaSort = canSort
                  ? sorted === "asc"
                    ? "ascending"
                    : sorted === "desc"
                      ? "descending"
                      : "none"
                  : undefined;

                return (
                  <TableHead
                    key={header.id}
                    title={meta?.title}
                    aria-sort={ariaSort}
                    className={cn(
                      "h-9 text-[11px]",
                      !isStarCol && "px-3 first:pl-5 last:pr-5",
                      isRight && "text-right",
                      meta?.groupDivider && "border-l border-slate-200/60 dark:border-slate-800/60",
                      stickyHeaderClasses(meta?.sticky),
                    )}
                  >
                    {canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className={cn(
                          "inline-flex items-center gap-1 rounded px-0.5 py-0.5 cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/50 hover:text-slate-900 dark:hover:text-slate-100",
                          isRight && "justify-end w-full",
                          sorted && "text-cyan-700 dark:text-cyan-300",
                        )}
                      >
                        <span>
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </span>
                        {sorted === "asc" ? "↑" : sorted === "desc" ? "↓" : ""}
                      </button>
                    ) : (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1",
                          isRight && "justify-end w-full",
                        )}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </span>
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow className="hover:bg-transparent dark:hover:bg-transparent">
              <TableCell
                colSpan={columns.length}
                className="py-12 text-center text-xs text-slate-500 dark:text-slate-400"
              >
                当前分组暂无标的，请在右上角输入代码添加或点亮星标。
              </TableCell>
            </TableRow>
          ) : filteredRows.length === 0 ? (
            <TableRow className="hover:bg-transparent dark:hover:bg-transparent">
              <TableCell
                colSpan={columns.length}
                className="py-12 text-center text-xs text-slate-500 dark:text-slate-400"
              >
                <span>没有匹配「{filterQuery.trim()}」的标的</span>
                <button
                  type="button"
                  onClick={() => setFilterQuery("")}
                  className="ml-2 font-medium text-cyan-700 hover:underline dark:text-cyan-300"
                >
                  清除筛选
                </button>
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} className="group">
                {row.getAllCells().map((cell) => {
                  const meta = cell.column.columnDef.meta;
                  const isRight = meta?.align === "right";
                  const isStarCol = meta?.sticky === "star";

                  return (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        "py-2.5",
                        !isStarCol && "px-3 first:pl-5 last:pr-5",
                        isRight && "text-right",
                        meta?.groupDivider &&
                          "border-l border-slate-200/60 dark:border-slate-800/60",
                        stickyBodyClasses(meta?.sticky),
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </section>
  );
}
