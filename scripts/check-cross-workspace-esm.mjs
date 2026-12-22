import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const FRONTEND_SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
const ALLOWED_CROSS_WORKSPACE_EXTS = new Set([".mjs", ".json"]);
const STATIC_RELATIVE_RE =
  /^[ \t]*(?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?(["'])(\.[^"'`\r\n]+)\1/gm;
const ANY_IMPORT_RE =
  /^[ \t]*(?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?(["'])([^"'`\r\n]+)\1/gm;
const CALL_IMPORT_RE = /\b(?:import|require)\(\s*(["'])(\.[^"'`\r\n]+)\1\s*\)/g;
const ANY_DYNAMIC_CALL_RE = /\bimport\(\s*(["'])([^"'`\r\n]+)\1\s*\)/g;
const COMMONJS_SYNTAX_RE = /\b(?:module(?:\[["']exports["']\]|\.exports)|exports(?:\.[A-Za-z_$]|\[["'])|require\s*\(|createRequire\b)/;

function collectMatchingFiles(dirPath, extensions) {
  if (!fs.existsSync(dirPath)) return [];
  /** @type {string[]} */
  const files = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "build") {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectMatchingFiles(fullPath, extensions));
    } else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

function extractRelativeSpecifiers(content) {
  /** @type {string[]} */
  const specifiers = [];
  for (const pattern of [STATIC_RELATIVE_RE, CALL_IMPORT_RE]) {
    pattern.lastIndex = 0;
    let match = pattern.exec(content);
    while (match !== null) {
      specifiers.push(match[2]);
      match = pattern.exec(content);
    }
  }
  return specifiers;
}

function hasTopLevelAwait(source) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escape = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      if (ch === "\\") {
        escape = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inTemplate && ch === "`") {
        inTemplate = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === "`") {
      inTemplate = true;
    } else if (ch === "{" || ch === "(") {
      depth += 1;
    } else if (ch === "}" || ch === ")") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && source.startsWith("await", i)) {
      const prev = i === 0 ? "" : source[i - 1];
      const next = source[i + 5] || "";
      if (!/[A-Za-z0-9_$]/.test(prev) && !/[A-Za-z0-9_$]/.test(next)) {
        return true;
      }
    }
  }
  return false;
}

function isInsideDir(baseDir, candidatePath) {
  const relative = path.relative(baseDir, candidatePath);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function stripComments(content) {
  return content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

export function findCrossWorkspaceEsmViolations(rootDir) {
  /** @type {string[]} */
  const violations = [];
  const electronDir = path.join(rootDir, "electron");
  const frontendDirs = [
    path.join(rootDir, "frontend", "app"),
    path.join(rootDir, "frontend", "tests"),
  ];

  for (const frontendDir of frontendDirs) {
    for (const filePath of collectMatchingFiles(frontendDir, FRONTEND_SOURCE_EXTS)) {
      const content = fs.readFileSync(filePath, "utf8");
      const relFile = path.relative(rootDir, filePath).replaceAll("\\", "/");
      for (const specifier of extractRelativeSpecifiers(content)) {
        const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
        const resolved = path.resolve(path.dirname(filePath), cleanSpecifier);
        if (!isInsideDir(electronDir, resolved)) continue;
        const ext = path.extname(resolved);
        if (!ALLOWED_CROSS_WORKSPACE_EXTS.has(ext)) {
          violations.push(
            `${relFile}: imports "${specifier}" from electron/; only .mjs ESM or .json modules may be imported from frontend/`,
          );
        }
      }
    }
  }

  const electronLibDir = path.join(electronDir, "lib");
  for (const mjsFile of collectMatchingFiles(electronLibDir, new Set([".mjs"]))) {
    const content = stripComments(fs.readFileSync(mjsFile, "utf8"));
    const relFile = path.relative(rootDir, mjsFile).replaceAll("\\", "/");
    if (COMMONJS_SYNTAX_RE.test(content)) {
      violations.push(
        `${relFile}: shared .mjs ESM module must not use module.exports, exports.*, require(), or createRequire`,
      );
    }
    for (const pattern of [ANY_IMPORT_RE, ANY_DYNAMIC_CALL_RE]) {
      pattern.lastIndex = 0;
      let match = pattern.exec(content);
      while (match !== null) {
        const spec = match[2];
        if (!spec.startsWith(".")) {
          violations.push(
            `${relFile}: shared .mjs ESM module must remain zero-dependency (disallowed import "${spec}")`,
          );
        }
        match = pattern.exec(content);
      }
    }
    if (hasTopLevelAwait(content)) {
      violations.push(`${relFile}: shared .mjs ESM module must not use top-level await`);
    }
  }

  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootDir = path.resolve(import.meta.dirname, "..");
  const violations = findCrossWorkspaceEsmViolations(rootDir);
  if (violations.length > 0) {
    console.error("Cross-workspace ESM guard failed:\n");
    for (const violation of violations) console.error(`- ${violation}`);
    process.exit(1);
  }
  console.log("Cross-workspace ESM guard passed.");
}
