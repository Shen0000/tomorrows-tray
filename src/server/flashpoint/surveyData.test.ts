import { afterEach, describe, expect, it, vi } from "vitest";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import {
  fetchPanelAnalytics,
  isCompletedEligibleResponse,
  isCompletedPublicResponse,
} from "./surveyData";
import { reserveDemoBudget } from "./demoBudget";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Flashpoint survey data", () => {
  it("uses the exact source filter for both totals and question frequencies", async () => {
    vi.stubEnv("MOCK_FLASHPOINT", "0");
    vi.stubEnv("WALLET_PRIVATE_KEY", `0x${"1".repeat(64)}`);
    const restGet = vi.spyOn(FlashpointMCPClient.prototype, "restGet").mockImplementation(async (path) => ({
      ok: true,
      status: 200,
      json: path.includes("/frequencies") ? [] : { complete: path.endsWith("=open") ? 4 : 30 },
      text: "",
    }));

    expect((await fetchPanelAnalytics("survey", "open")).total_responses).toBe(4);
    expect((await fetchPanelAnalytics("survey", "panel_30")).total_responses).toBe(30);
    expect(restGet.mock.calls.flat()).toEqual([
      "/api/v1/surveys/survey/analytics?panel_id=open",
      "/api/v1/surveys/survey/analytics/frequencies?panel_id=open",
      "/api/v1/surveys/survey/analytics?panel_id=panel_30",
      "/api/v1/surveys/survey/analytics/frequencies?panel_id=panel_30",
    ]);
  });

  it("requires a completed, eligible response with verified public-link provenance", () => {
    const response = {
      id: "resp_1",
      survey_id: "survey",
      status: "COMPLETE",
      panel_id: null,
      is_preview: false,
      excluded: false,
    };
    expect(isCompletedPublicResponse(response, "survey", "resp_1")).toBe(true);
    for (const override of [
      { panel_id: "synthetic_30" },
      { panel_id: undefined },
      { source: "synthetic" },
      { survey_id: "other" },
      { status: "INCOMPLETE" },
      { is_preview: true },
      { excluded: true },
    ]) {
      expect(isCompletedPublicResponse({ ...response, ...override }, "survey", "resp_1")).toBe(false);
    }
    expect(isCompletedEligibleResponse(
      { ...response, panel_id: "el_test_list" },
      "survey",
      "resp_1",
      ["el_test_list"],
    )).toBe(true);
    expect(isCompletedEligibleResponse(
      { ...response, panel_id: "el_other" },
      "survey",
      "resp_1",
      ["el_test_list"],
    )).toBe(false);
  });
});

it("enforces the shared demo budget across concurrent reservations", async () => {
  vi.stubEnv("DEMO_MAX_USDC", "1");
  const results = await Promise.allSettled([
    reserveDemoBudget(0.65),
    reserveDemoBudget(0.65),
  ]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  await expect(reserveDemoBudget(0.35)).resolves.toBeUndefined();
  await expect(reserveDemoBudget(0.01)).rejects.toThrow("Demo budget exceeded");
});
