import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

type CalendarProps = {
  month: string;
  selectedDate?: string | null;
  markedDates?: ReadonlySet<string>;
  maxDate?: string | null;
  onMonthChange: (month: string) => void;
  onSelect: (date: string) => void;
};

function buildCalendarCells(monthKey: string): Array<string | null> {
  const [year, month] = monthKey.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const leadingEmptyDays = (firstWeekday + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: leadingEmptyDays }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  return cells;
}

function shiftMonth(monthKey: string, offset: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonth(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return `${year}年${month}月`;
}

export function Calendar({
  month,
  selectedDate,
  markedDates = new Set<string>(),
  maxDate,
  onMonthChange,
  onSelect,
}: CalendarProps) {
  const cells = buildCalendarCells(month);
  const latestMonth = maxDate?.slice(0, 7);

  return (
    <div data-slot="calendar">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="上一个月"
          onClick={() => onMonthChange(shiftMonth(month, -1))}
        >
          ‹
        </Button>
        <span className="text-sm font-semibold">{formatMonth(month)}</span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="下一个月"
          disabled={Boolean(latestMonth && month >= latestMonth)}
          onClick={() => onMonthChange(shiftMonth(month, 1))}
        >
          ›
        </Button>
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
        {WEEKDAYS.map((weekday) => (
          <span key={weekday}>{weekday}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((date, index) => {
          if (!date) return <span key={`empty-${index}`} className="h-9" />;
          const hasMark = markedDates.has(date);
          const isFuture = Boolean(maxDate && date > maxDate);
          const isSelected = date === selectedDate;
          return (
            <button
              key={date}
              type="button"
              disabled={isFuture}
              title={hasMark ? `${date} · 有新闻` : `${date} · 无新闻`}
              onClick={() => onSelect(date)}
              className={cn(
                "relative flex h-9 items-center justify-center rounded-lg text-xs transition-colors",
                isSelected
                  ? "bg-cyan-600 font-semibold text-white shadow-sm"
                  : hasMark
                    ? "font-medium text-slate-800 hover:bg-cyan-500/15 dark:text-slate-100 dark:hover:bg-cyan-400/15"
                    : "text-slate-400 hover:bg-slate-100 dark:text-slate-500 dark:hover:bg-slate-800",
                isFuture && "cursor-not-allowed opacity-35",
              )}
            >
              {date.slice(-2)}
              {hasMark && !isSelected ? (
                <span className="absolute bottom-1 h-1 w-1 rounded-full bg-cyan-500" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
