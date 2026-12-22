import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findCrossWorkspaceEsmViolations } from "../../../scripts/check-cross-workspace-esm.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

describe("cross-workspace ESM boundary", () => {
  it("allows only .mjs and .json electron imports across frontend/", () => {
    expect(findCrossWorkspaceEsmViolations(REPO_ROOT)).toEqual([]);
  });

  it("flags CommonJS .js and extensionless electron imports from frontend/", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cross-esm-"));
    try {
      fs.mkdirSync(path.join(tempRoot, "frontend", "app"), { recursive: true });
      fs.mkdirSync(path.join(tempRoot, "electron", "lib"), { recursive: true });
      fs.writeFileSync(
        path.join(tempRoot, "frontend", "app", "sample.ts"),
        [
          'import { ok } from "../../electron/lib/good.mjs";',
          'import cfg from "../../electron/lib/cfg.json";',
          'import { bad } from "../../electron/lib/bad.js";',
          'const dyn = import("../../electron/lib/bare");',
        ].join("\n"),
      );

      const violations = findCrossWorkspaceEsmViolations(tempRoot);
      expect(violations).toHaveLength(2);
      expect(violations[0]).toContain("bad.js");
      expect(violations[1]).toContain("bare");
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("flags CommonJS syntax inside electron/lib/*.mjs", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cross-mjs-"));
    try {
      fs.mkdirSync(path.join(tempRoot, "electron", "lib"), { recursive: true });
      fs.writeFileSync(
        path.join(tempRoot, "electron", "lib", "shared.mjs"),
        "const fs = require('fs');\nmodule.exports = { fs };\n",
      );

      const violations = findCrossWorkspaceEsmViolations(tempRoot);
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain("electron/lib/shared.mjs");
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("flags bare external imports and top-level await inside electron/lib/*.mjs", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cross-esm-strict-"));
    try {
      fs.mkdirSync(path.join(tempRoot, "electron", "lib"), { recursive: true });
      fs.writeFileSync(
        path.join(tempRoot, "electron", "lib", "shared.mjs"),
        'import fs from "node:fs";\nexport const ready = await Promise.resolve(fs !== null);\n',
      );

      const violations = findCrossWorkspaceEsmViolations(tempRoot);
      expect(violations).toHaveLength(2);
      expect(violations[0]).toContain("zero-dependency");
      expect(violations[1]).toContain("top-level await");
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
