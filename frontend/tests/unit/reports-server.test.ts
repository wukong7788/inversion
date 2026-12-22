import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import {
  getReportDocument,
  getReportsDir,
  getReportsOverview,
  getReportsBySymbols,
  hasBrokenEarningsAmount,
  hasInvalidEarningsReport,
  listAnalystReports,
  listEarningsReports,
  listThesisReports,
  parseExcerptFromContent,
  parseSymbolsFromContent,
} from "~/utils/reports.server";

async function createSampleReportsWorkspace(): Promise<string> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-reports-fixture-"));
  const reportsDir = path.join(dataDir, "earnings", "reports");
  await fs.mkdir(path.join(reportsDir, "analyst"), { recursive: true });
  await fs.mkdir(path.join(reportsDir, "NVDA"), { recursive: true });
  await fs.mkdir(path.join(reportsDir, "AMD"), { recursive: true });

  await fs.writeFile(
    path.join(reportsDir, "analyst", "AI_CHIPS_CLOUD_MULTI_FACTOR_ANALYSIS_2026Q2.md"),
    `---\nsymbols: [NVDA, TSM, AVGO]\n---\n# 🚀 AI 芯片与算力链路多因子投研 (2026Q2)\n**基准时间**：2026-09-05\n**分析标的**：NVDA, TSM, AVGO\n\n## 核心业务重点摘要 (Executive Summary)\n- 算力供应链持续验证资本开支回报。\n`,
  );
  await fs.writeFile(
    path.join(reportsDir, "analyst", "AI_POWER_INFRASTRUCTURE_2026Q2.md"),
    `---\nsymbols: [CAT, GEV]\n---\n# 🚀 AI 电力基础设施专题 (2026Q2)\n**分析标的**：CAT, GEV\n\n## 核心业务重点摘要 (Executive Summary)\n- 数据中心电力瓶颈拉长交付周期。\n`,
  );
  await fs.writeFile(
    path.join(reportsDir, "analyst", "SAAS_V6_COMPARE_2026Q2.md"),
    `# 🚀 SaaS v6 横向比较 (2026Q2)\n**分析标的**：PLTR, CRM\n\n## 核心业务重点摘要 (Executive Summary)\n- FCF 与净留存率分化。\n`,
  );

  await fs.writeFile(
    path.join(reportsDir, "NVDA", "NVDA_FY2026Q4.md"),
    `# NVDA FY2026Q4 财报深度复盘\n**会议日期**：2026-02-26\n**参会高管**：CEO\n\n## 正面信息与亮点 (Bullish Highlights)\n1. **网络业务破纪录**：数据中心网络业务同比大幅扩张。\n\n## 负面信息与风险\n1. **供给约束**：先进封装产能仍偏紧。\n`,
  );
  await fs.writeFile(
    path.join(reportsDir, "AMD", "AMD_2026Q2.md"),
    `# AMD 2026Q2 财报复盘\n**会议日期**：2026-08-04\n\n## 正面信息与亮点\n1. **MI 系列放量**：数据中心 GPU 收入稳步抬升。\n\n## 负面信息与风险\n1. **嵌入式去库**：传统细分市场恢复节奏仍偏慢。\n`,
  );
  return dataDir;
}

describe("reports.server", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses explicit coverage without adding financial metric table labels", () => {
    expect(
      parseSymbolsFromContent("---\nsymbols: [BRK-B, NVDA]\n---\n| FCF | 20% |", "SECTOR.md"),
    ).toEqual(["BRK-B", "NVDA"]);
  });

  it("keeps an explicitly configured empty runtime isolated from repository reports", async () => {
    vi.stubEnv("INVERSION_DATA_DIR", "/nonexistent/inversion-test-runtime");
    expect(getReportsDir()).toBe("/nonexistent/inversion-test-runtime/earnings/reports");
    expect(await listAnalystReports()).toEqual([]);
  });

  it("detects shell-damaged amounts without rejecting valid dollar values", () => {
    expect(hasBrokenEarningsAmount("| EPS | **+zsh.29** | ")).toBe(true);
    expect(hasBrokenEarningsAmount("| Revenue | **.8 M** | ")).toBe(true);
    expect(hasBrokenEarningsAmount("| Revenue | **$771.8 M** | $735.0 M | ")).toBe(false);
    expect(
      hasInvalidEarningsReport("## 正面信息与亮点\n1. 增长\n## 负面信息与风险\n1. 回落\n"),
    ).toBe(false);
    expect(hasInvalidEarningsReport("## 正面信息与亮点\n1. 增长\n")).toBe(true);
  });

  it("sorts both report lists by file time down to seconds, not the covered date", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-reports-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    const reportsDir = path.join(dataDir, "earnings", "reports");
    const analystDir = path.join(reportsDir, "analyst");
    const earningsDir = path.join(reportsDir, "TEST");

    try {
      await fs.mkdir(analystDir, { recursive: true });
      await fs.mkdir(earningsDir);
      await fs.writeFile(
        path.join(reportsDir, "SAAS_IGV_TTM_2026Q2_MASTER.md"),
        "# Multi-symbol comparison\n",
      );
      await fs.writeFile(path.join(earningsDir, "TEST_2024Q4.md"), "# Broken\n| EPS | zsh.29 |\n");
      await fs.writeFile(
        path.join(earningsDir, "TEST_2024Q3.md"),
        "# Incomplete\n## 正面信息与亮点\n1. 增长。\n",
      );
      const files = [
        [path.join(analystDir, "OLD_2026Q2.md"), "2026-09-01", "2026-09-10T12:00:01Z"],
        [path.join(analystDir, "NEW_2025Q1.md"), "2025-01-01", "2026-09-10T12:00:02Z"],
        [path.join(earningsDir, "TEST_2026Q2.md"), "2026-09-01", "2026-09-10T12:00:01Z"],
        [path.join(earningsDir, "TEST_2025Q1.md"), "2025-01-01", "2026-09-10T12:00:02Z"],
      ];
      for (const [file, date, modifiedAt] of files) {
        await fs.writeFile(
          file,
          `# Test report\n**会议日期**：${date}\n## 正面信息与亮点\n1. 增长。\n## 负面信息与风险\n1. 回落。\n`,
        );
        await fs.utimes(file, new Date(modifiedAt), new Date(modifiedAt));
      }

      expect((await listAnalystReports()).map((report) => report.filename)).toEqual([
        "NEW_2025Q1.md",
        "OLD_2026Q2.md",
      ]);
      const earnings = await listEarningsReports();
      expect(earnings.excluded).toBe(2);
      expect(earnings.reports.map((report) => report.filename)).toEqual([
        "TEST_2025Q1.md",
        "TEST_2026Q2.md",
      ]);
      expect(await getReportDocument("SAAS_IGV_TTM_2026Q2_MASTER.md")).toBeNull();
      expect(await getReportDocument("TEST/TEST_2024Q4.md")).toBeNull();
      expect(await getReportDocument("TEST/TEST_2024Q3.md")).toBeNull();
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("does not read a report symlink pointing outside the report directory", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-report-link-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    const reportDir = path.join(dataDir, "earnings", "reports", "TEST");
    const outside = path.join(dataDir, "private.md");
    try {
      await fs.mkdir(reportDir, { recursive: true });
      await fs.writeFile(outside, "private content");
      await fs.symlink(outside, path.join(reportDir, "TEST_2026Q2.md"));
      expect(await getReportDocument("TEST/TEST_2026Q2.md")).toBeNull();
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("extracts Chinese blockquote findings without losing the capture group", () => {
    expect(
      parseExcerptFromContent(
        "> **三大量化研判**：\n> 核心业务持续增长，现金流与利润率保持改善。\n\n",
      ),
    ).toContain("现金流");
  });

  it("does not duplicate reports for case-insensitive duplicate symbols", async () => {
    const dataDir = await createSampleReportsWorkspace();
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    try {
      const single = await getReportsBySymbols(["NVDA"]);
      const duplicate = await getReportsBySymbols(["NVDA", "nvda"]);
      expect(duplicate.NVDA.map((report) => report.id)).toEqual(
        single.NVDA.map((report) => report.id),
      );
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("locates the reports directory", () => {
    const dir = getReportsDir();
    expect(dir).toBeDefined();
    expect(dir.length).toBeGreaterThan(0);
  });

  it("lists analyst and earnings reports with available symbols in an isolated workspace", async () => {
    const dataDir = await createSampleReportsWorkspace();
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    try {
      const analystReports = await listAnalystReports();
      expect(analystReports.length).toBe(3);
      expect(analystReports[0].tag).toBe("analyst");
      expect(analystReports[0].id).toMatch(/^analyst\/.+\.md$/);

      const { reports, symbols } = await listEarningsReports();
      expect(reports.length).toBe(2);
      expect(symbols).toContain("NVDA");
      expect(symbols).toContain("AMD");

      const doc = await getReportDocument("analyst/AI_CHIPS_CLOUD_MULTI_FACTOR_ANALYSIS_2026Q2.md");
      expect(doc).not.toBeNull();
      expect(doc?.meta.tag).toBe("analyst");
      expect(doc?.meta.title).toContain("AI");
      expect(doc?.content).toContain("# 🚀");

      const overview = await getReportsOverview();
      expect(overview.analyst.length).toBe(3);
      expect(overview.earnings.length).toBe(2);
      expect(overview.availableSymbols).toEqual(["AMD", "NVDA"]);
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("prevents directory traversal attacks", async () => {
    expect(await getReportDocument("../../package.json")).toBeNull();
    expect(await getReportDocument("/etc/passwd")).toBeNull();
    expect(await getReportDocument("../../../config.json")).toBeNull();
    expect(await getReportDocument("AMD/AMD_2026Q2.json")).toBeNull();
  });

  it("fetches reports by symbols and extracts priority excerpts", async () => {
    const dataDir = await createSampleReportsWorkspace();
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    try {
      const result = await getReportsBySymbols(["NVDA", "CAT"]);
      expect(result.NVDA.length).toBe(2);
      const nvdaTags = new Set(result.NVDA.map((r) => r.tag));
      expect(nvdaTags.has("analyst")).toBe(true);
      expect(nvdaTags.has("earnings")).toBe(true);

      const aiChipsReport = result.NVDA.find((r) =>
        r.id.includes("AI_CHIPS_CLOUD_MULTI_FACTOR_ANALYSIS"),
      );
      expect(aiChipsReport?.symbols).toEqual(["NVDA", "TSM", "AVGO"]);
      expect(result.CAT.find((r) => r.id.includes("AI_POWER"))?.symbols).toEqual(["CAT", "GEV"]);

      const textWithBoth = `
# Sample Report
**基准时间**：2026-09-05
**分析标的**：NVDA, TSM

## 2. 核心业务重点摘要 (Executive Summary)
- **数据中心高增**：数据中心单季破百亿美元。

## 3. 正面信息与亮点 (Bullish Highlights)
1. **网络业务破纪录**：单季网络业务突破 110 亿美元，同比狂飙 3.5 倍。
`;
      const excerpt1 = parseExcerptFromContent(textWithBoth);
      expect(excerpt1).not.toContain("基准时间");
      expect(excerpt1).toContain("网络业务破纪录");

      const aiChipsDoc = await getReportDocument(
        "analyst/AI_CHIPS_CLOUD_MULTI_FACTOR_ANALYSIS_2026Q2.md",
      );
      expect(aiChipsDoc?.meta.excerpt).not.toContain("基准时间");
      expect(aiChipsDoc?.meta.excerpt).toContain("算力供应链");

      const nvdaDoc = await getReportDocument("NVDA/NVDA_FY2026Q4.md");
      expect(nvdaDoc?.meta.excerpt).not.toContain("会议日期");
      expect(nvdaDoc?.meta.excerpt).toContain("网络业务破纪录");
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });

  it("classifies the consolidated thesis report once in an isolated runtime", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "inversion-thesis-report-"));
    vi.stubEnv("INVERSION_DATA_DIR", dataDir);
    const reportDir = path.join(dataDir, "earnings", "reports", "AMD");
    try {
      await fs.mkdir(reportDir, { recursive: true });
      await fs.writeFile(
        path.join(reportDir, "AMD_THESIS.md"),
        "# 🎯 标的投资主线全景研报：Example (AMD) · 2026Q2\n\nHurdles & Rerating Radar\n",
      );

      const thesisReports = await listThesisReports();
      expect(thesisReports).toHaveLength(1);
      expect(thesisReports[0]).toMatchObject({
        id: "AMD/AMD_THESIS.md",
        tag: "thesis",
        symbol: "AMD",
      });

      const earnings = await listEarningsReports();
      expect(earnings.excluded).toBe(0);
      expect(earnings.reports).toEqual([]);

      const overview = await getReportsOverview();
      expect(overview.thesis).toHaveLength(1);
      expect(overview.earnings).toHaveLength(0);
      expect(overview.availableSymbols).toContain("AMD");

      const doc = await getReportDocument("AMD/AMD_THESIS.md");
      expect(doc?.meta.tag).toBe("thesis");
      expect(doc?.content).toContain("Hurdles & Rerating Radar");
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  });
});
