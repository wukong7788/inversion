export interface PreviewTarget {
  href: string;
  title: string;
  type: "md" | "json";
  rawHref: string;
}

export interface MarkdownViewerProps {
  content: string;
  title?: string;
  date?: string | null;
  className?: string;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onBack?: () => void;
  backLabel?: string;
}

export interface MarkdownListItem {
  text: string;
  sublists?: MarkdownList[];
}

export interface MarkdownList {
  ordered: boolean;
  start?: number;
  items: MarkdownListItem[];
}

export type MarkdownAlertType = "IMPORTANT" | "NOTE" | "WARNING" | "TIP" | "CAUTION";

export type MarkdownTableAlign = "left" | "center" | "right";

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | {
      type: "table";
      headers: string[];
      aligns: MarkdownTableAlign[];
      rows: string[][];
    }
  | {
      type: "alert";
      alertType: MarkdownAlertType;
      lines: string[];
    }
  | { type: "blockquote"; lines: string[] }
  | { type: "code"; lang: string; code: string; closed?: boolean }
  | { type: "blockMath"; math: string }
  | { type: "list"; ordered: boolean; start?: number; items: (string | MarkdownListItem)[] }
  | { type: "hr" }
  | { type: "paragraph"; text: string };
