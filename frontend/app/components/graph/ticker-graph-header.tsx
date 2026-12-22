import { Button } from "~/components/ui/button";
import { ReportsIcon, ScheduleIcon } from "~/components/ui/icons";
import { Select } from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import type { GraphViewMode } from "./types";

const CANVAS_SECTIONS = [
  { id: "section-valuation", label: "估值预期" },
  { id: "section-peers", label: "同业对标" },
  { id: "section-hurdles", label: "拆弹泳道" },
  { id: "section-logic", label: "逻辑与红队" },
  { id: "section-timeline", label: "价格与验证" },
] as const;

export function TickerGraphHeader({
  symbol,
  availableSymbols,
  mode,
  hasThesis,
  hasHurdles = true,
  factOnlyMode,
  isRefreshing,
  bridgeAvailable,
  schedulerRunning,
  stoppingScheduler = false,
  activeRunPhase = null,
  backLabel,
  onBack,
  onSymbolChange,
  onModeChange,
  onToggleFactOnly,
  onRefresh,
  onOpenScheduler,
  onStopDeduction,
}: {
  symbol: string;
  availableSymbols: string[];
  mode: GraphViewMode;
  hasThesis: boolean;
  hasHurdles?: boolean;
  factOnlyMode: boolean;
  isRefreshing: boolean;
  bridgeAvailable: boolean;
  schedulerRunning: boolean;
  stoppingScheduler?: boolean;
  activeRunPhase?: string | null;
  backLabel: string;
  onBack: () => void;
  onSymbolChange: (symbol: string) => void;
  onModeChange: (mode: GraphViewMode) => void;
  onToggleFactOnly: (checked: boolean) => void;
  onRefresh: () => void;
  onOpenScheduler: () => void;
  onStopDeduction?: () => void;
}) {
  const scrollToSection = (sectionId: string) => {
    if (typeof document === "undefined") return;
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="shrink-0">
      <header className="app-header">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex size-9 items-center justify-center rounded-xl bg-cyan-500/10 text-cyan-600 dark:bg-cyan-500/20 dark:text-cyan-300 border border-cyan-500/30 shrink-0">
            <ReportsIcon size={18} />
          </div>
          <h1 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Ticker Graph
          </h1>
          <Select
            aria-label="选择研究标的"
            value={symbol}
            onChange={(e) => onSymbolChange(e.target.value)}
            className="h-8 w-28 font-mono tabular-nums text-xs font-semibold"
          >
            {availableSymbols.map((sym) => (
              <option key={sym} value={sym}>
                {sym}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="h-8 px-2.5 gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <span className="leading-none">←</span>
            <span>{backLabel}</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {bridgeAvailable && schedulerRunning && (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                <span className="inline-block size-1.5 rounded-full bg-amber-500 animate-pulse" />
                <span>
                  {stoppingScheduler || activeRunPhase === "cancelling" ? "正在停止…" : "推演中…"}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={stoppingScheduler || activeRunPhase === "cancelling" || !onStopDeduction}
                onClick={onStopDeduction}
                className="h-8 px-2.5 text-xs border-rose-500/50 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300"
              >
                停止推演
              </Button>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenScheduler}
            className="h-8 px-2.5 text-xs gap-1.5"
          >
            <ScheduleIcon size={14} />
            <span>定时流水线</span>
            {schedulerRunning && (
              <span className="inline-block size-1.5 rounded-full bg-amber-500 animate-pulse" />
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing}
            onClick={onRefresh}
            className="h-8 px-2.5 text-xs"
          >
            {isRefreshing ? "刷新中…" : "刷新"}
          </Button>
        </div>
      </header>

      <div
        className="border-b px-6 py-2.5 shrink-0"
        style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
      >
        <div className="mx-auto w-full max-w-[1440px] px-2 flex flex-wrap items-center justify-between gap-3">
          <Tabs value={mode} onValueChange={(v) => onModeChange(v as GraphViewMode)}>
            <TabsList className="h-8">
              <TabsTrigger value="canvas" className="px-3 py-1 text-xs">
                单标的图谱
              </TabsTrigger>
              <TabsTrigger value="compare" className="px-3 py-1 text-xs">
                主题横评
              </TabsTrigger>
              <TabsTrigger value="documents" className="px-3 py-1 text-xs">
                文档归档
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {mode === "canvas" && (
            <div className="flex flex-wrap items-center gap-4">
              {hasThesis && (
                <nav
                  aria-label="单标的章节导航"
                  className="hidden xl:flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400"
                >
                  {CANVAS_SECTIONS.filter((sec) => hasHurdles || sec.id !== "section-hurdles").map(
                    (sec) => (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => scrollToSection(sec.id)}
                        className={cn(
                          "px-2.5 py-1 rounded-lg transition-colors cursor-pointer",
                          "hover:bg-slate-200/60 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100",
                        )}
                      >
                        {sec.label}
                      </button>
                    ),
                  )}
                </nav>
              )}

              <label
                className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer"
                title="仅高亮 SEC 事实与模型测算节点，淡化管理层口头陈述与逻辑推演"
              >
                <Switch checked={factOnlyMode} onCheckedChange={onToggleFactOnly} />
                <span>仅看事实与测算</span>
              </label>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
