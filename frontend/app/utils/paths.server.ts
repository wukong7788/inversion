import fs from "fs";
import path from "path";

let cachedProjectRoot: { cwd: string; root: string } | null = null;

export function getProjectRoot(): string {
  if (process.env.INVERSION_PROJECT_ROOT) {
    return path.resolve(process.env.INVERSION_PROJECT_ROOT);
  }
  const cwd = process.cwd();
  if (cachedProjectRoot && cachedProjectRoot.cwd === cwd) {
    return cachedProjectRoot.root;
  }
  let curr = cwd;
  for (let i = 0; i < 5; i++) {
    if (
      fs.existsSync(path.join(curr, "package.json")) &&
      fs.existsSync(path.join(curr, "frontend"))
    ) {
      cachedProjectRoot = { cwd, root: curr };
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  cachedProjectRoot = { cwd, root: cwd };
  return cwd;
}

export function getDataDir(): string {
  if (process.env.INVERSION_DATA_DIR) {
    return path.resolve(process.env.INVERSION_DATA_DIR);
  }
  return path.resolve(getProjectRoot(), "data");
}

export function getEarningsReportsDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "earnings", "reports");
}

export function getEarningsTranscriptsDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "earnings", "transcripts");
}

export function getEarningsSummariesDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "earnings", "summaries");
}

export function getEarningsEvidenceDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "earnings", "evidence");
}

export function getResearchThesesDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "thesis");
}

export function getResearchLogicChainsDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "research", "logic_chains");
}

export function getResearchNarrativesDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "research", "narratives");
}

export function getLogsDir(dataDir = getDataDir()): string {
  return path.resolve(dataDir, "logs");
}

export interface DataDirectoryHealth {
  dataDir: string;
  exists: boolean;
  writable: boolean;
  earnings: boolean;
  research: boolean;
  logs: boolean;
  starred: boolean;
}

export function getDataDirectoryInfo(): DataDirectoryHealth {
  const dir = getDataDir();
  if (!fs.existsSync(dir)) {
    return {
      dataDir: dir,
      exists: false,
      writable: false,
      earnings: false,
      research: false,
      logs: false,
      starred: false,
    };
  }
  let writable = false;
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    writable = true;
  } catch {
    writable = false;
  }
  return {
    dataDir: dir,
    exists: true,
    writable,
    earnings: fs.existsSync(path.join(dir, "earnings")),
    research: fs.existsSync(path.join(dir, "research")) || fs.existsSync(path.join(dir, "thesis")),
    logs: fs.existsSync(path.join(dir, "logs")),
    starred: fs.existsSync(path.join(dir, "starred.json")),
  };
}
