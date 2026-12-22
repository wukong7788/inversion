import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loader } from "~/routes/api.evidence";

describe("api.evidence loader", () => {
  let tempDataDir: string;
  let originalDataDir: string | undefined;

  beforeEach(async () => {
    originalDataDir = process.env.INVERSION_DATA_DIR;
    tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "api-evidence-test-"));
    process.env.INVERSION_DATA_DIR = tempDataDir;
  });

  afterEach(async () => {
    if (originalDataDir === undefined) {
      delete process.env.INVERSION_DATA_DIR;
    } else {
      process.env.INVERSION_DATA_DIR = originalDataDir;
    }
    await fs.rm(tempDataDir, { recursive: true, force: true });
  });
  it("rejects missing file parameter", async () => {
    const res = await loader({ request: new Request("http://localhost/api/evidence") });
    expect(res.status).toBe(400);
  });

  it("blocks directory traversal attempts", async () => {
    const res = await loader({
      request: new Request("http://localhost/api/evidence?file=../../../../etc/passwd"),
    });
    expect(res.status).toBe(403);
  });

  it("blocks null bytes and absolute paths", async () => {
    const resNull = await loader({
      request: new Request("http://localhost/api/evidence?file=some%00file.json"),
    });
    expect(resNull.status).toBe(400);

    const resAbs = await loader({
      request: new Request("http://localhost/api/evidence?file=/etc/passwd"),
    });
    expect(resAbs.status).toBe(400);
  });

  it("returns 404 for missing evidence files and serves existing ones with proper content type", async () => {
    const missingRes = await loader({
      request: new Request("http://localhost/api/evidence?file=BIGTECH_V2_20260929/tables.md"),
    });
    expect(missingRes.status).toBe(404);

    const { getEarningsEvidenceDir } = await import("~/utils/paths.server");
    const sampleDir = path.join(path.resolve(getEarningsEvidenceDir()), "BIGTECH_V2_20260929");
    await fs.mkdir(sampleDir, { recursive: true });
    await fs.writeFile(path.join(sampleDir, "tables.md"), "# Sample Evidence\n", "utf-8");

    const res = await loader({
      request: new Request("http://localhost/api/evidence?file=BIGTECH_V2_20260929/tables.md"),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/markdown");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const text = await res.text();
    expect(text).toContain("Sample Evidence");
  });

  it("blocks symlink escape pointing outside evidence directory", async () => {
    const fs = await import("fs/promises");
    const path = await import("path");
    const { getEarningsEvidenceDir } = await import("~/utils/paths.server");
    const evidenceDir = path.resolve(getEarningsEvidenceDir());

    await fs.mkdir(evidenceDir, { recursive: true });
    const symlinkPath = path.join(evidenceDir, "test_symlink_escape.json");
    try {
      await fs.symlink("/etc/passwd", symlinkPath);
      const res = await loader({
        request: new Request("http://localhost/api/evidence?file=test_symlink_escape.json"),
      });
      expect(res.status).toBe(403);
    } catch (e: unknown) {
      // In restricted environments where symlinks cannot be created, skip
      if ((e as { code?: string })?.code !== "EPERM") {
        throw e;
      }
    } finally {
      await fs.unlink(symlinkPath).catch(() => {});
    }
  });

  it("serves html files with CSP sandbox and nosniff headers", async () => {
    const fs = await import("fs/promises");
    const path = await import("path");
    const { getEarningsEvidenceDir } = await import("~/utils/paths.server");
    const evidenceDir = path.resolve(getEarningsEvidenceDir());

    await fs.mkdir(evidenceDir, { recursive: true });
    const htmlPath = path.join(evidenceDir, "test_security_sample.html");
    await fs.writeFile(htmlPath, "<html><body>safe</body></html>", "utf-8");

    try {
      const res = await loader({
        request: new Request("http://localhost/api/evidence?file=test_security_sample.html"),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("text/html");
      expect(res.headers.get("Content-Security-Policy")).toContain("sandbox");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    } finally {
      await fs.unlink(htmlPath).catch(() => {});
    }
  });
});
