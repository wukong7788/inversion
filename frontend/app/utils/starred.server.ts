import fs from "fs";
import path from "path";
import { getDataDir } from "./paths.server";

const STARRED_FILE = "starred.json";

function starredPath(): string {
  return path.join(getDataDir(), STARRED_FILE);
}

export function loadStarred(): string[] {
  try {
    const raw = fs.readFileSync(starredPath(), "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return [
      ...new Set(
        parsed
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim().toUpperCase()),
      ),
    ];
  } catch {
    return [];
  }
}

export function saveStarred(symbols: string[]): string[] {
  const deduped = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))].sort();
  fs.mkdirSync(path.dirname(starredPath()), { recursive: true });
  fs.writeFileSync(starredPath(), `${JSON.stringify(deduped, null, 2)}\n`, "utf-8");
  return deduped;
}

export function toggleStarred(symbol: string): { starred: string[]; added: boolean } {
  const current = loadStarred();
  const upper = symbol.trim().toUpperCase();
  const idx = current.indexOf(upper);
  if (idx >= 0) {
    current.splice(idx, 1);
    return { starred: saveStarred(current), added: false };
  }
  current.push(upper);
  return { starred: saveStarred(current), added: true };
}
