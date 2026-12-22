import { useTheme, type Theme } from "~/components/theme-provider";
import { cn } from "~/lib/utils";

const THEME_OPTIONS: ReadonlyArray<{
  value: Theme;
  label: string;
  subtitle: string;
}> = [
  {
    value: "light",
    label: "Light",
    subtitle: "浅色界面，适合明亮环境",
  },
  {
    value: "dark",
    label: "Dark",
    subtitle: "深色界面，适合低光终端视角",
  },
  {
    value: "system",
    label: "System",
    subtitle: "自动跟随操作系统外观设置",
  },
];

export function ThemeSettingsCard() {
  const { theme, setTheme } = useTheme();
  const activeOption = THEME_OPTIONS.find((option) => option.value === theme) ?? THEME_OPTIONS[2];

  return (
    <section
      className="rounded-2xl border bg-white/75 dark:bg-slate-900/55 backdrop-blur-md divide-y divide-slate-200/70 dark:divide-slate-800/70 overflow-hidden"
      style={{ borderColor: "var(--shell-border)" }}
    >
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Appearance &amp; Theme
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Choose the application color theme. Changes apply immediately and are saved locally on
            this device.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          Current: {activeOption.label}
        </span>
      </div>

      <div className="px-6 py-5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Theme mode">
          {THEME_OPTIONS.map((option) => {
            const isSelected = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setTheme(option.value)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer",
                  isSelected
                    ? "border-cyan-500/60 bg-cyan-50/70 text-cyan-900 dark:border-cyan-500/50 dark:bg-cyan-500/15 dark:text-cyan-100"
                    : "border-slate-200/80 bg-transparent text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800/40",
                )}
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {option.label}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {option.subtitle}
                  </div>
                </div>
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full transition-colors",
                    isSelected ? "bg-cyan-500" : "bg-slate-300 dark:bg-slate-700",
                  )}
                />
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
