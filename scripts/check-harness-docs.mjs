import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { findCrossWorkspaceEsmViolations } from "./check-cross-workspace-esm.mjs";

const root = path.resolve(import.meta.dirname, "..");
const requiredFiles = [
  "AGENTS.md",
  "README.md",
  "docs/MIGRATION_BLUEPRINT.md",
  "package.json",
  "pyproject.toml",
];
const errors = [];

function read(relativePath) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) {
    errors.push(`${relativePath}: missing required file`);
    return "";
  }
  return fs.readFileSync(absolutePath, "utf8");
}

for (const file of requiredFiles) read(file);

const skillDirName = fs.existsSync(path.join(root, ".agents", "skills")) ? ".agents" : ".agent";
const skillsBase = path.join(root, skillDirName, "skills");
if (fs.existsSync(skillsBase)) {
  for (const skillName of fs.readdirSync(skillsBase)) {
    const skillDir = path.join(skillsBase, skillName);
    if (!fs.statSync(skillDir).isDirectory()) continue;
    const relativePath = `${skillDirName}/skills/${skillName}/SKILL.md`;
    const content = read(relativePath);
    if (!content.startsWith("---\n") || !/^name:\s*.+$/m.test(content) || !/^description:\s*.+$/m.test(content)) {
      errors.push(`${relativePath}: frontmatter must include name and description`);
    }
  }
}

const packageFiles = ["package.json", "frontend/package.json", "electron/package.json"].filter((f) =>
  fs.existsSync(path.join(root, f)),
);
if (packageFiles.length > 0) {
  const packages = packageFiles.map((file) => ({ file, value: JSON.parse(read(file)) }));
  const rootVersion = packages[0].value.version;
  const rootPackageManager = packages[0].value.packageManager;
  for (const { file, value } of packages.slice(1)) {
    if (value.version !== rootVersion) {
      errors.push(`${file}: version ${value.version} does not match root ${rootVersion}`);
    }
    if (value.packageManager !== rootPackageManager) {
      errors.push(`${file}: packageManager ${value.packageManager} does not match root ${rootPackageManager}`);
    }
  }
  const pyprojectVersion = read("pyproject.toml").match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  if (pyprojectVersion !== rootVersion) {
    errors.push(`pyproject.toml: version ${pyprojectVersion || "missing"} does not match root ${rootVersion}`);
  }
}

for (const violation of findCrossWorkspaceEsmViolations(root)) {
  errors.push(violation);
}

const YFINANCE_ALLOWLIST = new Set([
  "pyproject.toml",
  "src/data_provider/__init__.py",
  "src/data_provider/omdo.py",
  "src/data_provider/yfinance_market.py",
  "data/sector_metrics.py",
  "tests/test_data_provider.py",
]);
const HYGIENE_PATTERNS = [
  [/@duckdb\/node-api/i, "@duckdb/node-api reference"],
  [/\bduckdb\b/i, "duckdb reference"],
  [/\byfinance\b/i, "yfinance reference"],
  [/\bpyarrow\b/i, "pyarrow reference"],
  [/\/Users\/(?!mock\b|tester\b|runner\b|username\b|example\b)[a-zA-Z0-9_-][a-zA-Z0-9._-]*/, "hardcoded developer home path"],
  [/\/home\/(?!mock\b|tester\b|runner\b|user\b|example\b)[a-zA-Z0-9_-][a-zA-Z0-9._-]*/, "hardcoded developer home path"],
  [/\bwatchlist_config\.json\b/i, "watchlist_config.json reference"],
  [/\bdata_config\.json\b/i, "data_config.json reference"],
  [/\brtk\b/i, "developer CLI wrapper residue"],
];

const SCAN_DIRS = ["src", "data", "strategies", "electron", "frontend", ".agents/skills", "tests", "scripts", "docs"];
const SCAN_FILES = ["pyproject.toml", "package.json", "bunfig.toml", "conftest.py", "README.md", "AGENTS.md", "CHANGELOG.md", "DESIGN.md"];
const SKIP_DIRS = new Set(["node_modules", ".venv", "build", "dist", ".react-router", "__pycache__", ".git"]);
const SKIP_REL_PREFIXES = [
  ".agents/skills/code-review/",
  "data/app-skills/",
  "data/earnings/",
  "data/research/",
  "data/logs/",
  "data/screener/",
  "data/watchlist.json",
  "scripts/check-harness-docs.mjs",
];
const TEXT_EXTS = new Set([
  ".py",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".sh",
  ".txt",
  ".json",
  ".md",
  ".yaml",
  ".yml",
  ".toml",
  ".css",
]);

function collectScanFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    const rel = path.relative(root, fullPath).replaceAll("\\", "/");
    if (SKIP_REL_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix))) {
      continue;
    }
    if (entry.isDirectory()) {
      results.push(...collectScanFiles(fullPath));
    } else if (entry.isFile() && TEXT_EXTS.has(path.extname(entry.name))) {
      results.push(fullPath);
    }
  }
  return results;
}

const filesToScan = [
  ...SCAN_FILES.map((f) => path.join(root, f)).filter((f) => fs.existsSync(f)),
  ...SCAN_DIRS.flatMap((d) => collectScanFiles(path.join(root, d))),
];

for (const filePath of filesToScan) {
  const rel = path.relative(root, filePath).replaceAll("\\", "/");
  const content = fs.readFileSync(filePath, "utf8");
  for (const [pattern, label] of HYGIENE_PATTERNS) {
    if (label === "yfinance reference" && YFINANCE_ALLOWLIST.has(rel)) {
      continue;
    }
    if (pattern.test(content)) {
      errors.push(`${rel}: Open-Core hygiene violation (${label})`);
    }
  }
}

if (errors.length > 0) {
  console.error("Harness & Open-Core hygiene check failed:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Harness & Open-Core hygiene check passed (${requiredFiles.length} docs, ${filesToScan.length} scanned files).`);
