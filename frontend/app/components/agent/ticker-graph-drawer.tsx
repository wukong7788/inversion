import { Link } from "react-router";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";

interface TickerGraphDrawerProps {
  starred: string[];
  thesisCount: number;
  availableGraphSymbols: string[];
  newTicker: string;
  starredError: string | null;
  onNewTickerChange: (value: string) => void;
  onToggleStarred: (symbol: string) => Promise<void> | void;
}

/**
 * Flat hairline side drawer displaying starred tickers and locally archived Ticker Graph research.
 */
export function TickerGraphDrawer({
  starred,
  thesisCount,
  availableGraphSymbols,
  newTicker,
  starredError,
  onNewTickerChange,
  onToggleStarred,
}: TickerGraphDrawerProps) {
  const graphSymbolSet = new Set(availableGraphSymbols);
  const starredSet = new Set(starred);
  const unstarredGraphSymbols = availableGraphSymbols.filter((sym) => !starredSet.has(sym));

  return (
    <aside
      aria-label="Ticker Graph Drawer"
      className="w-80 border-l flex flex-col shrink-0 overflow-y-auto p-5 space-y-5 backdrop-blur-xl"
      style={{ borderColor: "var(--shell-border)", background: "var(--shell-card)" }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Ticker Graph</h2>
          <p className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            已存档 {thesisCount} · 星标 {starred.length}
          </p>
        </div>
        <Link
          to="/graph"
          className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline shrink-0"
        >
          全屏图谱 →
        </Link>
      </div>

      <div className="space-y-1.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onToggleStarred(newTicker);
          }}
          className="flex gap-1.5"
        >
          <Input
            value={newTicker}
            onChange={(e) => onNewTickerChange(e.target.value.toUpperCase())}
            placeholder="添加星标代码 (如 NVDA)"
            aria-label="添加星标代码"
            className="h-8 text-xs font-mono"
          />
          <Button type="submit" size="sm" variant="outline" className="h-8 text-xs shrink-0">
            添加
          </Button>
        </form>
        {starredError && (
          <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">
            {starredError}
          </p>
        )}
      </div>

      <section className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          星标标的
        </div>
        {starred.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/60 dark:bg-slate-950/40 px-4 py-3 text-xs text-slate-400">
            暂无本地星标标的
          </div>
        ) : (
          <ul className="rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/60 dark:bg-slate-950/40 divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden">
            {starred.map((sym) => (
              <li key={sym} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <Link
                    to={`/graph?symbol=${encodeURIComponent(sym)}`}
                    className="font-mono text-xs font-medium text-cyan-700 dark:text-cyan-300 hover:underline truncate"
                  >
                    {sym}
                  </Link>
                  {graphSymbolSet.has(sym) && (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                      · 已有图谱
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void onToggleStarred(sym)}
                  aria-label={`移除星标 ${sym}`}
                  className="inline-flex size-5 items-center justify-center rounded-md text-xs text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer shrink-0"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {unstarredGraphSymbols.length > 0 && (
        <section className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            本地已存档图谱
          </div>
          <ul className="rounded-2xl border border-slate-200/80 dark:border-slate-800/80 bg-white/60 dark:bg-slate-950/40 divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden">
            {unstarredGraphSymbols.map((sym) => (
              <li key={sym} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <Link
                  to={`/graph?symbol=${encodeURIComponent(sym)}`}
                  className="font-mono text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-cyan-600 dark:hover:text-cyan-300 hover:underline truncate"
                >
                  {sym}
                </Link>
                <button
                  type="button"
                  onClick={() => void onToggleStarred(sym)}
                  aria-label={`添加星标 ${sym}`}
                  className="text-[11px] text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300 transition-colors cursor-pointer shrink-0"
                >
                  + 星标
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}
