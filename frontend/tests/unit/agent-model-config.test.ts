import { describe, expect, it } from "vitest";
import {
  AGENT_EFFORT_LABELS,
  AGENT_EFFORT_OPTIONS,
  AGENT_MODEL_OPTIONS,
  DEFAULT_AGENT_EFFORT,
  DEFAULT_AGENT_MODEL_ID,
  DEFAULT_AGENT_MODEL_LABEL,
  normalizeAgentEffort,
  normalizeAgentModelId,
  resolveAgentModelLabel,
} from "~/utils/agent-model-config";

describe("agent-model-config", () => {
  it("defaults to Gemini 4 Hydrogen and medium effort", () => {
    expect(DEFAULT_AGENT_MODEL_ID).toBe("gemini-4-hydrogen");
    expect(DEFAULT_AGENT_MODEL_LABEL).toBe("Gemini 4 Hydrogen");
    expect(DEFAULT_AGENT_EFFORT).toBe("medium");
    expect(AGENT_EFFORT_OPTIONS.map((o) => o.value)).toEqual(["medium", "high", "xhigh", "low"]);
    expect(AGENT_EFFORT_LABELS.xhigh).toBe("XHigh");
  });

  it("normalizes legacy max and extra effort values to xhigh", () => {
    expect(normalizeAgentEffort("max")).toBe("xhigh");
    expect(normalizeAgentEffort("EXTRA")).toBe("xhigh");
    expect(normalizeAgentEffort("xhigh")).toBe("xhigh");
    expect(normalizeAgentEffort("low")).toBe("low");
    expect(normalizeAgentEffort("medium")).toBe("medium");
    expect(normalizeAgentEffort("high")).toBe("high");
    expect(normalizeAgentEffort(null)).toBe("medium");
    expect(normalizeAgentEffort("invalid")).toBe("medium");
  });

  it("resolves fallback and legacy model names to Gemini 4 Hydrogen", () => {
    expect(resolveAgentModelLabel(null)).toBe("Gemini 4 Hydrogen");
    expect(resolveAgentModelLabel({ model: "" })).toBe("Gemini 4 Hydrogen");
    expect(resolveAgentModelLabel({ model: "default" })).toBe("Gemini 4 Hydrogen");
    expect(resolveAgentModelLabel({ model: "Gemini 3.8 Flash" })).toBe("Gemini 4 Hydrogen");
    expect(resolveAgentModelLabel({ model: "gemini-3.8-flash" })).toBe("Gemini 4 Hydrogen");
    expect(resolveAgentModelLabel({ model: "Gemini 4 Carbon" })).toBe("Gemini 4 Carbon");
    expect(resolveAgentModelLabel({ model: "gemini-4-neon" })).toBe("Gemini 4 Neon");
    expect(resolveAgentModelLabel({ model: "Gemini 4 Hydrogen" }, "gemini-4-neon")).toBe(
      "Gemini 4 Neon",
    );
  });

  it("exposes Gemini 4 Neon in AGENT_MODEL_OPTIONS and normalizes model IDs", () => {
    expect(AGENT_MODEL_OPTIONS.map((m) => m.id)).toContain("gemini-4-neon");
    expect(normalizeAgentModelId("gemini-4-neon")).toBe("gemini-4-neon");
    expect(normalizeAgentModelId("default")).toBe("gemini-4-hydrogen");
    expect(normalizeAgentModelId("")).toBe("gemini-4-hydrogen");
  });
});
