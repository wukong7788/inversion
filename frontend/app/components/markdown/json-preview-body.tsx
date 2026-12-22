import { useMemo } from "react";

/**
 * Formatted JSON preview body with size guard and structural summary stats.
 */
export function JsonPreviewBody({ rawJson }: { rawJson: string }) {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, data: JSON.parse(rawJson) as unknown };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "JSON 语法解析失败" };
    }
  }, [rawJson]);

  const formatted = useMemo(() => {
    if (!parsed.ok) return rawJson;
    if (rawJson.length > 2_000_000) {
      return (
        `/* JSON 文件较大 (${(rawJson.length / 1024 / 1024).toFixed(2)} MB)，已跳过美化展开以避免卡顿。前 100KB 预览： */\n` +
        rawJson.slice(0, 100_000) +
        "\n\n... [后续内容已截断，请点击右上角「新窗口」打开完整文件]"
      );
    }
    return JSON.stringify(parsed.data, null, 2);
  }, [parsed, rawJson]);

  const stats = useMemo(() => {
    if (!parsed.ok || typeof parsed.data !== "object" || parsed.data === null) {
      return null;
    }
    if (Array.isArray(parsed.data)) {
      return {
        label: `${parsed.data.length} 个数组项`,
        lineCount: formatted.split("\n").length,
      };
    }
    const count = Object.keys(parsed.data).length;
    return {
      label: `${count} 个顶层属性`,
      lineCount: formatted.split("\n").length,
    };
  }, [parsed, formatted]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-1 font-mono">
        <span>{stats ? stats.label : parsed.ok ? "单值 JSON" : "原始文本 (非标准 JSON)"}</span>
        <span>
          {stats ? `${stats.lineCount} 行 · ` : ""}
          {(rawJson.length / 1024).toFixed(1)} KB
        </span>
      </div>
      <div className="rounded-xl border border-slate-200/80 bg-slate-900 dark:border-slate-800 p-4 overflow-x-auto shadow-inner max-h-[60vh]">
        <pre className="font-mono text-xs text-amber-200/90 dark:text-amber-100/90 leading-relaxed whitespace-pre font-normal selection:bg-amber-500/30">
          <code>{formatted}</code>
        </pre>
      </div>
    </div>
  );
}
