import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  getAppSkillsDirectory,
  getSkillsList,
  PROJECT_DEV_ONLY_SKILLS,
  toggleSkillStatus,
} from "~/utils/skills.server";

describe("skills.server utility", () => {
  const originalDataDir = process.env.INVERSION_DATA_DIR;
  let tempDir: string | null = null;

  afterEach(() => {
    if (originalDataDir === undefined) {
      delete process.env.INVERSION_DATA_DIR;
    } else {
      process.env.INVERSION_DATA_DIR = originalDataDir;
    }
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("loads APP domain skills into isolated app-skills dir without exposing dev-only skills", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "app-skills-test-"));
    process.env.INVERSION_DATA_DIR = tempDir;

    const skills = await getSkillsList();
    expect(Array.isArray(skills)).toBe(true);
    expect(skills.length).toBeGreaterThanOrEqual(7);
    expect(getAppSkillsDirectory()).toBe(path.join(tempDir, "app-skills"));

    const advisor = skills.find((s) => s.id === "options-advisor");
    expect(advisor).toBeDefined();
    expect(advisor?.category).toBe("quant");
    expect(advisor?.title).toContain("期权策略顾问");
    expect(advisor?.details.purpose).toBeTruthy();
    expect(advisor?.tags).toContain("美股期权");

    const analyst = skills.find((s) => s.id === "analyst");
    expect(analyst).toBeDefined();
    expect(analyst?.category).toBe("research");

    const shortTerm = skills.find((s) => s.id === "short-term-options");
    expect(shortTerm).toBeDefined();
    expect(shortTerm?.category).toBe("quant");
    expect(shortTerm?.tags).toContain("5-14 DTE");
    expect(shortTerm?.details.underlyingCli).toContain("data.short_term_options");

    const weeklyIncome = skills.find((s) => s.id === "weekly-income-options");
    expect(weeklyIncome).toBeDefined();
    expect(weeklyIncome?.category).toBe("quant");
    expect(weeklyIncome?.tags).toContain("每周收租");
    expect(weeklyIncome?.details.underlyingCli).toContain("--profile income");

    for (const devSkillId of PROJECT_DEV_ONLY_SKILLS) {
      expect(skills.find((s) => s.id === devSkillId)).toBeUndefined();
    }
  });

  it("toggles skill state only in app-skills without mutating .agents/skills", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "app-skills-toggle-test-"));
    process.env.INVERSION_DATA_DIR = tempDir;

    const initial = await getSkillsList();
    const ib = initial.find((s) => s.id === "ib-skill");
    expect(ib?.enabled).toBe(true);

    const disableRes = await toggleSkillStatus("ib-skill", false);
    expect(disableRes.success).toBe(true);
    expect(fs.existsSync(path.join(tempDir, "app-skills", "ib-skill", "SKILL.md.disabled"))).toBe(
      true,
    );
    const projectIbSkillMd = path.resolve(
      process.cwd(),
      "..",
      ".agents",
      "skills",
      "ib-skill",
      "SKILL.md",
    );
    expect(fs.existsSync(projectIbSkillMd)).toBe(true);

    const afterDisable = await getSkillsList();
    expect(afterDisable.find((s) => s.id === "ib-skill")?.enabled).toBe(false);

    const devToggle = await toggleSkillStatus("code-review", false);
    expect(devToggle.success).toBe(false);
  });

  it("handles non-existent skill toggle gracefully without crashing", async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "app-skills-missing-test-"));
    process.env.INVERSION_DATA_DIR = tempDir;

    const res = await toggleSkillStatus("non-existent-skill-xyz", false);
    expect(res.success).toBe(false);
    expect(res.error).toContain("不存在");

    const traversalRes = await toggleSkillStatus("../package.json", false);
    expect(traversalRes.success).toBe(false);
    const slashRes = await toggleSkillStatus("ib-skill/../../etc", false);
    expect(slashRes.success).toBe(false);
  });
});
