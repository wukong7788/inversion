export type LinkFileType =
  | "md"
  | "csv"
  | "html"
  | "json"
  | "pdf"
  | "parquet"
  | "py"
  | "excel"
  | "text"
  | "zip"
  | "image"
  | "web"
  | "anchor"
  | "other";

export interface LinkMeta {
  type: LinkFileType;
  extension: string;
  label: string;
  badgeClass: string;
  icon: string;
  tooltip: string;
}

const EXTENSION_MAP: Record<string, Omit<LinkMeta, "extension">> = {
  md: {
    type: "md",
    label: "MD",
    icon: "📄",
    badgeClass:
      "bg-cyan-500/10 text-cyan-700 border-cyan-500/30 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/40",
    tooltip: "Markdown 文档 (.md)",
  },
  markdown: {
    type: "md",
    label: "MD",
    icon: "📄",
    badgeClass:
      "bg-cyan-500/10 text-cyan-700 border-cyan-500/30 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/40",
    tooltip: "Markdown 文档 (.markdown)",
  },
  json: {
    type: "json",
    label: "JSON",
    icon: "{ }",
    badgeClass:
      "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40",
    tooltip: "JSON 数据快照 (.json)",
  },
  csv: {
    type: "csv",
    label: "CSV",
    icon: "📊",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40",
    tooltip: "CSV 数据表格 (.csv)",
  },
  pdf: {
    type: "pdf",
    label: "PDF",
    icon: "📕",
    badgeClass:
      "bg-rose-500/10 text-rose-700 border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/40",
    tooltip: "PDF 文档 (.pdf)",
  },
  parquet: {
    type: "parquet",
    label: "PARQUET",
    icon: "🗄️",
    badgeClass:
      "bg-purple-500/10 text-purple-700 border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300 dark:border-purple-500/40",
    tooltip: "Parquet 列式数据 (.parquet)",
  },
  py: {
    type: "py",
    label: "PY",
    icon: "🐍",
    badgeClass:
      "bg-indigo-500/10 text-indigo-700 border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/40",
    tooltip: "Python 脚本/对照表 (.py)",
  },
  xlsx: {
    type: "excel",
    label: "XLSX",
    icon: "📈",
    badgeClass:
      "bg-teal-500/10 text-teal-700 border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/40",
    tooltip: "Excel 工作簿 (.xlsx)",
  },
  xls: {
    type: "excel",
    label: "XLS",
    icon: "📈",
    badgeClass:
      "bg-teal-500/10 text-teal-700 border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/40",
    tooltip: "Excel 工作簿 (.xls)",
  },
  txt: {
    type: "text",
    label: "TXT",
    icon: "📝",
    badgeClass:
      "bg-slate-500/10 text-slate-700 border-slate-500/30 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/40",
    tooltip: "纯文本文件 (.txt)",
  },
  log: {
    type: "text",
    label: "LOG",
    icon: "📝",
    badgeClass:
      "bg-slate-500/10 text-slate-700 border-slate-500/30 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/40",
    tooltip: "日志文件 (.log)",
  },
  zip: {
    type: "zip",
    label: "ZIP",
    icon: "📦",
    badgeClass:
      "bg-stone-500/10 text-stone-700 border-stone-500/30 dark:bg-stone-500/15 dark:text-stone-300 dark:border-stone-500/40",
    tooltip: "压缩归档 (.zip)",
  },
  tar: {
    type: "zip",
    label: "TAR",
    icon: "📦",
    badgeClass:
      "bg-stone-500/10 text-stone-700 border-stone-500/30 dark:bg-stone-500/15 dark:text-stone-300 dark:border-stone-500/40",
    tooltip: "归档文件 (.tar)",
  },
  gz: {
    type: "zip",
    label: "GZ",
    icon: "📦",
    badgeClass:
      "bg-stone-500/10 text-stone-700 border-stone-500/30 dark:bg-stone-500/15 dark:text-stone-300 dark:border-stone-500/40",
    tooltip: "压缩文件 (.gz)",
  },
  png: {
    type: "image",
    label: "PNG",
    icon: "🖼️",
    badgeClass:
      "bg-violet-500/10 text-violet-700 border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40",
    tooltip: "图片文件 (.png)",
  },
  jpg: {
    type: "image",
    label: "JPG",
    icon: "🖼️",
    badgeClass:
      "bg-violet-500/10 text-violet-700 border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40",
    tooltip: "图片文件 (.jpg)",
  },
  jpeg: {
    type: "image",
    label: "JPEG",
    icon: "🖼️",
    badgeClass:
      "bg-violet-500/10 text-violet-700 border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40",
    tooltip: "图片文件 (.jpeg)",
  },
  svg: {
    type: "image",
    label: "SVG",
    icon: "🖼️",
    badgeClass:
      "bg-violet-500/10 text-violet-700 border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40",
    tooltip: "矢量图片 (.svg)",
  },
  webp: {
    type: "image",
    label: "WEBP",
    icon: "🖼️",
    badgeClass:
      "bg-violet-500/10 text-violet-700 border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/40",
    tooltip: "图片文件 (.webp)",
  },
};

const WEB_EXTENSIONS = new Set(["html", "htm", "aspx", "asp", "php", "jsp", "shtml", "cgi"]);

const WEB_META_CONFIG = {
  type: "web" as const,
  label: "WEB",
  icon: "🌐",
  badgeClass:
    "bg-sky-500/10 text-sky-700 border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40",
};

/**
 * Detects the file type and metadata from a markdown link target href.
 */
export function detectLinkFileType(href: string): LinkMeta | null {
  if (!href || typeof href !== "string") return null;

  const trimmed = href.trim();
  if (trimmed.startsWith("#")) {
    return null; // Local section anchor, no badge needed
  }

  const isHttp = /^https?:\/\//i.test(trimmed);

  // Strip query string and fragment
  const pathOnly = trimmed.split("#")[0].split("?")[0].trim();
  const lastSegment = pathOnly.split("/").pop() || "";

  // Extract file extension
  const extMatch = lastSegment.match(/\.([a-zA-Z0-9]+)$/);
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();

    // 1. Check data/document assets first (.md, .json, .csv, .pdf, .xlsx, .parquet, .zip, etc.)
    const config = EXTENSION_MAP[ext];
    if (config) {
      return {
        ...config,
        extension: ext,
      };
    }

    // 2. Web pages (.html, .htm, .aspx, .asp, .php, .jsp, etc.)
    if (WEB_EXTENSIONS.has(ext)) {
      return {
        ...WEB_META_CONFIG,
        extension: ext,
        tooltip: `Web 网页 (.${ext})`,
      };
    }

    // 3. If it's an HTTP URL with an arbitrary dynamic extension, treat as web page
    if (isHttp) {
      return {
        ...WEB_META_CONFIG,
        extension: ext,
        tooltip: `外部 Web 网页 (.${ext})`,
      };
    }

    // Generic unknown local file
    return {
      type: "other",
      extension: ext,
      label: ext.toUpperCase().slice(0, 6),
      icon: "📎",
      badgeClass:
        "bg-slate-500/10 text-slate-700 border-slate-500/30 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/40",
      tooltip: `文件 (${ext.toUpperCase()})`,
    };
  }

  // If no extension, check if it's an external web URL (e.g. press release page)
  if (isHttp) {
    return {
      ...WEB_META_CONFIG,
      extension: "",
      tooltip: "外部 Web 网页",
    };
  }

  return null;
}

/**
 * Resolves a markdown link href into a safe, clickable URL.
 * - Leaves http(s)://, mailto:, and # intact.
 * - Translates relative evidence paths (e.g. `../../evidence/...`) to `/api/evidence?file=...`
 */
export function resolveSafeHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (/^(?:https?:\/\/|mailto:|\/(?!\/)|#)/i.test(trimmed)) {
    return trimmed;
  }

  // Check for relative evidence link: e.g. `../../evidence/...` or `../evidence/...`
  const evidenceMatch = trimmed.match(/(?:^|\/|\.\.\/)evidence\/(.+)$/i);
  if (evidenceMatch) {
    const subpath = evidenceMatch[1];
    return `/api/evidence?file=${encodeURIComponent(subpath)}`;
  }

  // Otherwise prevent arbitrary schemes like javascript:
  return "#";
}
