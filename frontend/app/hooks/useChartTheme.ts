import { useEffect, useMemo, useState } from "react";
import { useTheme } from "~/components/theme-provider";

/** Chart theme colors for lightweight-charts */
export interface ChartColors {
  background: string;
  text: string;
  grid: string;
  border: string;
  legendBg: string;
  legendBorder: string;
}

/**
 * Hook to get theme-aware chart colors
 * Resolves 'system' theme to actual dark/light preference
 */
export const useChartTheme = () => {
  const { theme } = useTheme();
  const [systemDark, setSystemDark] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const isDark = useMemo(() => {
    if (theme === "dark") return true;
    if (theme === "light") return false;
    return systemDark;
  }, [theme, systemDark]);

  const colors: ChartColors = useMemo(
    () => ({
      background: isDark ? "#111827" : "#ffffff",
      text: isDark ? "#9ca3af" : "#374151",
      grid: isDark ? "#1f2937" : "#e5e7eb",
      border: isDark ? "#374151" : "#d1d5db",
      legendBg: isDark ? "bg-gray-900/90" : "bg-white/95",
      legendBorder: isDark ? "border-gray-700" : "border-slate-200",
    }),
    [isDark],
  );

  return { isDark, colors, theme };
};
