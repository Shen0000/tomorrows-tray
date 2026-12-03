import { describe, expect, it } from "vitest";
import { estimateToolCostUsdc } from "./flashpointClient";

describe("estimateToolCostUsdc", () => {
  it("returns known defaults", () => {
    expect(estimateToolCostUsdc("demographics")).toBeCloseTo(0.05);
    expect(estimateToolCostUsdc("tool_survey")).toBeCloseTo(0.5);
    expect(estimateToolCostUsdc("panel")).toBeCloseTo(0.5);
    expect(
      estimateToolCostUsdc("panel", { action: "create_and_run" }),
    ).toBeCloseTo(0.6);
    expect(estimateToolCostUsdc("presentation")).toBeCloseTo(0.25);
    expect(estimateToolCostUsdc("chat")).toBeCloseTo(0.01);
  });
});
