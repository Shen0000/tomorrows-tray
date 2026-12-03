import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { prisma } from "../db";
import { getDemoShop } from "../shops";
import {
  resetResearchRunner,
  setResearchRunner,
} from "../flashpoint/runResearch";
import pulseFixture from "../flashpoint/__fixtures__/orchestrator-pulse.json";
import baselineFixture from "../flashpoint/__fixtures__/orchestrator-baseline.json";
import { runCopilotAction, type CopilotAction } from "./actions";

async function runDemoAction(action: CopilotAction) {
  return runCopilotAction(action, await getDemoShop());
}

describe("copilot actions with mocked orchestrator", () => {
  beforeEach(() => {
    setResearchRunner(async (opts) => {
      if (opts.maxBudgetUsdc <= 0.01) {
        throw new Error("budget_exceeded");
      }
      if (opts.action === "baseline") {
        return baselineFixture;
      }
      return pulseFixture;
    });
  });

  afterEach(() => {
    resetResearchRunner();
  });

  it("pulse_survey persists Campaign + Shop.activeSurveyId", async () => {
    const result = await runDemoAction("pulse_survey");
    expect(result.ok).toBe(true);
    expect(result.surveyId).toBe("surv_pulse_demo_001");
    expect(result.publicLinkUrl).toContain("flashpoint");

    const shop = await getDemoShop();
    expect(shop.activeSurveyId).toBe("surv_pulse_demo_001");

    const campaign = await prisma.campaign.findFirst({
      where: { shopId: shop.id, surveyId: "surv_pulse_demo_001" },
    });
    expect(campaign?.status).toBe("LIVE");
    expect(campaign?.publicLinkUrl).toContain("surv_pulse_demo_001");
  });

  it("neighborhood_baseline updates syntheticPanelId + snapshot", async () => {
    await runDemoAction("pulse_survey");
    const result = await runDemoAction("neighborhood_baseline");
    expect(result.ok).toBe(true);
    expect(result.panelId).toBe("panel_synth_demo_001");

    const shop = await getDemoShop();
    expect(shop.syntheticPanelId).toBe("panel_synth_demo_001");

    const snap = await prisma.analyticsSnapshot.findFirst({
      where: {
        surveyId: shop.activeSurveyId ?? "surv_pulse_demo_001",
        sourceType: "SYNTHETIC",
      },
    });
    expect(snap).toBeTruthy();
  });

  it("prep_notes does not call Flashpoint research runner", async () => {
    let called = false;
    setResearchRunner(async () => {
      called = true;
      return pulseFixture;
    });
    const prevKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    try {
      const result = await runDemoAction("prep_notes");
      expect(result.ok).toBe(true);
      expect(called).toBe(false);
      expect(result.spentUsdc).toBe(0);
      expect(result.message.length).toBeGreaterThan(10);
    } finally {
      if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
    }
  });

  it("surfaces budget exceeded", async () => {
    setResearchRunner(async () => {
      throw new Error("budget_exceeded: maxBudgetUsdc reached");
    });
    const result = await runDemoAction("pulse_survey");
    expect(result.ok).toBe(false);
    expect(result.code).toBe("BUDGET_EXCEEDED");
  });

  it("saves incomplete publish as DRAFT and resumes confirm on next pulse", async () => {
    setResearchRunner(async () => ({
      output:
        "Built survey_id: surv_draft_001 conversation_id: conv_draft_001 Public link: https://app.flashpoint.ai/s/surv_draft_001\nThe budget ran out before the last confirmation. Treat it as not live yet.",
      spentUsdc: 1,
      budgetUsdc: 2,
      stepsUsed: 4,
    }));

    const first = await runDemoAction("pulse_survey");
    expect(first.ok).toBe(false);
    expect(first.code).toBe("NEEDS_PUBLISH_CONFIRM");

    const draft = await prisma.campaign.findFirst({
      where: { surveyId: "surv_draft_001" },
    });
    expect(draft?.status).toBe("DRAFT");

    setResearchRunner(async (opts) => {
      expect(opts.maxBudgetUsdc).toBe(1);
      expect(opts.userGoal).toContain("conv_draft_001");
      return {
        output:
          "Published LIVE. survey_id: surv_draft_001 conversation_id: conv_draft_001 Public link: https://app.flashpoint.ai/s/surv_draft_001",
        spentUsdc: 0.5,
        budgetUsdc: 1,
        stepsUsed: 2,
      };
    });

    const second = await runDemoAction("pulse_survey");
    expect(second.ok).toBe(true);
    const live = await prisma.campaign.findFirst({
      where: { surveyId: "surv_draft_001" },
    });
    expect(live?.status).toBe("LIVE");
  });
});
