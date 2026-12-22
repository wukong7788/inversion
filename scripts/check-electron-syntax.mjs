import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const ELECTRON_DIR = path.join(ROOT_DIR, "electron");
const SCRIPT_EXTS = new Set([".js", ".mjs"]);

function collectScripts(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  /** @type {string[]} */
  const files = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectScripts(fullPath));
    } else if (entry.isFile() && SCRIPT_EXTS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

const targets = [
  path.join(ELECTRON_DIR, "main.js"),
  path.join(ELECTRON_DIR, "preload.js"),
  ...collectScripts(path.join(ELECTRON_DIR, "lib")),
  ...collectScripts(path.join(ELECTRON_DIR, "tests")),
].filter((filePath) => fs.existsSync(filePath));

/** @type {string[]} */
const failures = [];

const nodeBinary = process.versions?.bun ? "node" : process.execPath;

for (const filePath of targets) {
  try {
    execFileSync(nodeBinary, ["--check", filePath], { stdio: "pipe" });
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error && error.stderr
        ? String(error.stderr).trim()
        : String(error);
    failures.push(`${path.relative(ROOT_DIR, filePath)}: ${stderr}`);
  }
}

if (failures.length > 0) {
  console.error("Electron syntax check failed:\n");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Electron syntax check passed (${targets.length} files).`);
