import fs from "fs";
import path from "path";
import { getDataDir } from "./paths.server";
import { loadStarred } from "./starred.server";

export interface WatchlistGroup {
  name: string;
  symbols: string[];
}

export interface WatchlistState {
  groups: WatchlistGroup[];
}

const WATCHLIST_FILE = "watchlist.json";
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,11}$/;
export const STARRED_GROUP_NAME = "★ Starred";

const DEFAULT_GROUPS: WatchlistGroup[] = [
  { name: "Mag 7", symbols: ["AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA"] },
  { name: "AI & Cloud", symbols: ["PLTR", "CRM", "NOW", "CRWD", "SNOW", "NET", "MDB"] },
  { name: "Semiconductors", symbols: ["TSM", "AVGO", "AMD", "ASML", "SMH"] },
  { name: "Core ETFs", symbols: ["SPY", "QQQ", "IWM", "GLD", "TLT"] },
];

function watchlistPath(): string {
  return path.join(getDataDir(), WATCHLIST_FILE);
}

export function normalizeTickerSymbol(raw: string): string | null {
  const clean = raw.trim().toUpperCase();
  return SYMBOL_RE.test(clean) ? clean : null;
}

export function normalizeGroupName(raw: string): string | null {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 40 || clean === STARRED_GROUP_NAME) {
    return null;
  }
  return clean;
}

function sanitizeGroups(rawGroups: unknown): WatchlistGroup[] {
  if (!Array.isArray(rawGroups))
    return DEFAULT_GROUPS.map((g) => ({ ...g, symbols: [...g.symbols] }));
  const seenNames = new Set<string>();
  const sanitized: WatchlistGroup[] = [];
  for (const item of rawGroups) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? normalizeGroupName(rec.name) : null;
    if (!name || seenNames.has(name.toLowerCase())) continue;
    seenNames.add(name.toLowerCase());
    const rawSyms = Array.isArray(rec.symbols) ? rec.symbols : [];
    const symbols = [
      ...new Set(
        rawSyms
          .filter((s): s is string => typeof s === "string")
          .map((s) => normalizeTickerSymbol(s))
          .filter((s): s is string => s !== null),
      ),
    ];
    sanitized.push({ name, symbols });
  }
  return sanitized;
}

function writeWatchlist(state: WatchlistState): WatchlistState {
  const target = watchlistPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmpPath = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, "utf-8");
  fs.renameSync(tmpPath, target);
  return state;
}

export function loadWatchlist(): WatchlistState {
  const target = watchlistPath();
  if (!fs.existsSync(target)) {
    return { groups: DEFAULT_GROUPS.map((g) => ({ name: g.name, symbols: [...g.symbols] })) };
  }
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(target, "utf-8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "groups" in parsed) {
      return { groups: sanitizeGroups((parsed as { groups: unknown }).groups) };
    }
  } catch {
    // Fall through to clean defaults on corrupt watchlist file without overwriting disk.
  }
  return { groups: DEFAULT_GROUPS.map((g) => ({ name: g.name, symbols: [...g.symbols] })) };
}

export function resolveDisplayGroups(groups: WatchlistGroup[]): string[] {
  return [STARRED_GROUP_NAME, ...groups.map((g) => g.name)];
}

export function resolveActiveGroup(
  requestedGroup: string | null,
  groups: WatchlistGroup[],
  starred: string[],
): string {
  const display = resolveDisplayGroups(groups);
  if (requestedGroup && display.includes(requestedGroup)) {
    return requestedGroup;
  }
  if (starred.length > 0) return STARRED_GROUP_NAME;
  return groups[0]?.name ?? STARRED_GROUP_NAME;
}

export function resolveSymbolsForGroup(
  groupName: string,
  groups: WatchlistGroup[],
  starred: string[],
): string[] {
  if (groupName === STARRED_GROUP_NAME) {
    return [...starred];
  }
  return [...(groups.find((g) => g.name === groupName)?.symbols ?? [])];
}

export function collectAllWatchlistSymbols(groups: WatchlistGroup[], starred: string[]): string[] {
  return [...new Set([...starred, ...groups.flatMap((g) => g.symbols)])];
}

export function addWatchlistGroup(groupNameRaw: string): {
  ok: boolean;
  watchlist: WatchlistState;
  error?: string;
} {
  const name = normalizeGroupName(groupNameRaw);
  const current = loadWatchlist();
  if (!name) {
    return { ok: false, watchlist: current, error: "分组名称无效（1–40 字符）" };
  }
  if (current.groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, watchlist: current, error: `分组已存在: ${name}` };
  }
  const next = writeWatchlist({ groups: [...current.groups, { name, symbols: [] }] });
  return { ok: true, watchlist: next };
}

export function deleteWatchlistGroup(groupNameRaw: string): {
  ok: boolean;
  watchlist: WatchlistState;
  error?: string;
} {
  const name = normalizeGroupName(groupNameRaw);
  const current = loadWatchlist();
  if (!name) {
    return { ok: false, watchlist: current, error: "不可删除保留分组或空名称" };
  }
  const filtered = current.groups.filter((g) => g.name !== name);
  if (filtered.length === current.groups.length) {
    return { ok: false, watchlist: current, error: `分组不存在: ${name}` };
  }
  return { ok: true, watchlist: writeWatchlist({ groups: filtered }) };
}

export function addSymbolToGroup(
  groupNameRaw: string,
  symbolRaw: string,
): { ok: boolean; watchlist: WatchlistState; error?: string } {
  const name = normalizeGroupName(groupNameRaw);
  const symbol = normalizeTickerSymbol(symbolRaw);
  const current = loadWatchlist();
  if (!name) {
    return { ok: false, watchlist: current, error: "请选择有效的自定义分组" };
  }
  if (!symbol) {
    return { ok: false, watchlist: current, error: `标的代码格式无效: ${symbolRaw}` };
  }
  const idx = current.groups.findIndex((g) => g.name === name);
  if (idx < 0) {
    return { ok: false, watchlist: current, error: `分组不存在: ${name}` };
  }
  const nextGroups = current.groups.map((g, i) =>
    i === idx && !g.symbols.includes(symbol) ? { ...g, symbols: [...g.symbols, symbol] } : g,
  );
  return { ok: true, watchlist: writeWatchlist({ groups: nextGroups }) };
}

export function removeSymbolFromGroup(
  groupNameRaw: string,
  symbolRaw: string,
): { ok: boolean; watchlist: WatchlistState; error?: string } {
  const name = normalizeGroupName(groupNameRaw);
  const symbol = normalizeTickerSymbol(symbolRaw);
  const current = loadWatchlist();
  if (!name || !symbol) {
    return { ok: false, watchlist: current, error: "无效的分组或标的参数" };
  }
  const nextGroups = current.groups.map((g) =>
    g.name === name ? { ...g, symbols: g.symbols.filter((s) => s !== symbol) } : g,
  );
  return { ok: true, watchlist: writeWatchlist({ groups: nextGroups }) };
}

export function getWatchlistOverview(): {
  starred: string[];
  groups: WatchlistGroup[];
  allSymbols: string[];
} {
  const starred = loadStarred();
  const { groups } = loadWatchlist();
  return {
    starred,
    groups,
    allSymbols: collectAllWatchlistSymbols(groups, starred),
  };
}
