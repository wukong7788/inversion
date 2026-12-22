import { describe, expect, it } from "vitest";
import { detectLinkFileType, resolveSafeHref } from "~/utils/link-type";

describe("detectLinkFileType", () => {
  it("detects Markdown (.md) files", () => {
    const meta = detectLinkFileType("../../evidence/BIGTECH_V2_20260929/tables.md");
    expect(meta).not.toBeNull();
    expect(meta?.type).toBe("md");
    expect(meta?.label).toBe("MD");
    expect(meta?.icon).toBe("📄");
  });

  it("detects JSON (.json) files", () => {
    const meta = detectLinkFileType("../../evidence/BIGTECH_V2_20260929/snapshot.json");
    expect(meta).not.toBeNull();
    expect(meta?.type).toBe("json");
    expect(meta?.label).toBe("JSON");
    expect(meta?.icon).toBe("{ }");
  });

  it("detects CSV (.csv) files", () => {
    const meta = detectLinkFileType("https://example.com/data/sp500.csv?download=true");
    expect(meta).not.toBeNull();
    expect(meta?.type).toBe("csv");
    expect(meta?.label).toBe("CSV");
    expect(meta?.icon).toBe("📊");
  });

  it("detects HTML / HTM / ASPX / PHP pages as WEB", () => {
    const metaHtm = detectLinkFileType(
      "https://www.sec.gov/Archives/edgar/data/1018724/000101872426000024/amzn-20260630xex991.htm",
    );
    expect(metaHtm).not.toBeNull();
    expect(metaHtm?.type).toBe("web");
    expect(metaHtm?.label).toBe("WEB");
    expect(metaHtm?.icon).toBe("🌐");
    expect(metaHtm?.tooltip).toContain(".htm");

    const metaAspx = detectLinkFileType("https://www.sec.gov/edgar/searchedgar/companysearch.aspx");
    expect(metaAspx).not.toBeNull();
    expect(metaAspx?.type).toBe("web");
    expect(metaAspx?.label).toBe("WEB");
    expect(metaAspx?.icon).toBe("🌐");
    expect(metaAspx?.tooltip).toContain(".aspx");

    const metaHtml = detectLinkFileType("/docs/report.html#summary");
    expect(metaHtml).not.toBeNull();
    expect(metaHtml?.type).toBe("web");
    expect(metaHtml?.label).toBe("WEB");
  });

  it("detects PDF (.pdf) files", () => {
    const meta = detectLinkFileType(
      "https://www.sec.gov/Archives/edgar/data/1996810/000199681026000147/gev2q2026form8-k.pdf",
    );
    expect(meta).not.toBeNull();
    expect(meta?.type).toBe("pdf");
    expect(meta?.label).toBe("PDF");
  });

  it("detects general external web links as WEB", () => {
    const meta = detectLinkFileType(
      "https://www.microsoft.com/en-us/Investor/earnings/FY-2026-Q1/press-release-webcast",
    );
    expect(meta).not.toBeNull();
    expect(meta?.type).toBe("web");
    expect(meta?.label).toBe("WEB");
    expect(meta?.icon).toBe("🌐");
  });

  it("ignores in-page anchor links", () => {
    const meta = detectLinkFileType("#section-3");
    expect(meta).toBeNull();
  });
});

describe("resolveSafeHref", () => {
  it("keeps http/https and anchors intact", () => {
    expect(resolveSafeHref("https://sec.gov")).toBe("https://sec.gov");
    expect(resolveSafeHref("#heading")).toBe("#heading");
    expect(resolveSafeHref("/graph")).toBe("/graph");
  });

  it("translates relative evidence links to /api/evidence", () => {
    expect(resolveSafeHref("../../evidence/BIGTECH_V2_20260929/snapshot.json")).toBe(
      "/api/evidence?file=BIGTECH_V2_20260929%2Fsnapshot.json",
    );
    expect(resolveSafeHref("../evidence/tables.md")).toBe("/api/evidence?file=tables.md");
  });

  it("neutralizes dangerous protocols and protocol-relative URLs", () => {
    expect(resolveSafeHref("javascript:alert(1)")).toBe("#");
    expect(resolveSafeHref("data:text/html,<script>alert(1)</script>")).toBe("#");
    expect(resolveSafeHref("vbscript:msgbox(1)")).toBe("#");
    expect(resolveSafeHref("//evil.com/phish")).toBe("#");
  });
});
