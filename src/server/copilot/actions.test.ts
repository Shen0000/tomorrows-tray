import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { prisma } from "../db";
import { getDemoShop } from "../shops";
import {
  resetResearchRunner,
  setResearchRunner,
} from "../flashpoint/runResearch";
import pulseFixture from "../flashpoint/__fixtures__/orchestrator-pulse.json";
import { runCopilotAction, type CopilotAction } from "./actions";

async function runDemoAction(action: CopilotAction) {
  return runCopilotAction(action, await getDemoShop());
}

describe("copilot actions with mocked orchestrator", () => {
  beforeEach(() => {
    setResearchRunner(async () => pulseFixture);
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
      expect(opts.maxBudgetUsdc).toBe(1.5);
      expect(opts.userGoal).toContain("conv_draft_001");
      return {
        output:
          "Published LIVE. survey_id: surv_draft_001 conversation_id: conv_draft_001 Public link: https://app.flashpoint.ai/s/surv_draft_001",
        spentUsdc: 0.5,
        budgetUsdc: 1.5,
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

  it("merges Claude final text when tool_survey output lacks the public URL", async () => {
    setResearchRunner(async () => ({
      output:
        "The survey is now live.\nPublic link: https://app.flashpoint.ai/s/surv_merge_001\nconversation_id: conv_merge_001",
      spentUsdc: 1,
      budgetUsdc: 2,
      stepsUsed: 3,
      toolOutputs: [
        {
          name: "tool_survey",
          content: 'survey_id: "surv_merge_001" status: awaiting_publish_confirmation',
          conversationId: "conv_merge_001",
        },
      ],
    }));

    const result = await runDemoAction("pulse_survey");
    expect(result.ok).toBe(true);
    expect(result.surveyId).toBe("surv_merge_001");
    expect(result.publicLinkUrl).toContain("surv_merge_001");
  });

  it("passes a Flashpoint tool brief without Tomorrow's Tray system instructions", async () => {
    let toolBrief: string | undefined;
    let systemPrompt: string | undefined;
    setResearchRunner(async (opts) => {
      toolBrief = opts.toolBrief;
      systemPrompt = opts.systemPrompt;
      return pulseFixture;
    });

    await runDemoAction("pulse_survey");
    expect(systemPrompt).toContain("You are Tomorrow's Tray");
    expect(toolBrief).toBeTruthy();
    expect(toolBrief).not.toContain("You are Tomorrow's Tray");
    expect(toolBrief).toContain("completion redirect / promo claim URL");
  });

  it("keeps DRAFT when REST is denied and Claude does not confirm LIVE", async () => {
    vi.spyOn(FlashpointMCPClient.prototype, "restGet").mockResolvedValue({
      ok: false,
      status: 403,
      json: { error: "forbidden" },
      text: "forbidden",
    });

    setResearchRunner(async () => ({
      output:
        "Survey ready but not confirmed LIVE. survey_id: surv_rest_denied_001 conversation_id: conv_rest_001 Public link: https://app.flashpoint.ai/s/surv_rest_denied_001",
      spentUsdc: 1,
      budgetUsdc: 2.5,
      stepsUsed: 3,
      toolOutputs: [
        {
          name: "tool_survey",
          content:
            'Created survey_id: "surv_rest_denied_001". Public link: https://app.flashpoint.ai/s/surv_rest_denied_001',
          conversationId: "conv_rest_001",
        },
      ],
    }));

    try {
      const result = await runDemoAction("pulse_survey");
      expect(result.ok).toBe(false);
      expect(result.code).toBe("NEEDS_PUBLISH_CONFIRM");
      const draft = await prisma.campaign.findFirst({
        where: { surveyId: "surv_rest_denied_001" },
      });
      expect(draft?.status).toBe("DRAFT");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("accepts LIVE from Claude evidence when surveys REST denies the wallet", async () => {
    vi.spyOn(FlashpointMCPClient.prototype, "restGet").mockResolvedValue({
      ok: false,
      status: 401,
      json: { error: "unauthorized" },
      text: "unauthorized",
    });

    // Clear DRAFTs so this creates a fresh pulse instead of resuming a prior incomplete one.
    const shop = await getDemoShop();
    await prisma.campaign.deleteMany({ where: { shopId: shop.id, status: "DRAFT" } });

    setResearchRunner(async () => ({
      output:
        "The survey is now live.\nsurvey_id: surv_rest_live_001\nconversation_id: conv_rest_live\nPublic link: https://app.flashpoint.ai/s/surv_rest_live_001",
      spentUsdc: 1.5,
      budgetUsdc: 2.5,
      stepsUsed: 4,
      toolOutputs: [
        {
          name: "tool_survey",
          content: '{"status":"active","survey_id":"surv_rest_live_001"}',
          conversationId: "conv_rest_live",
        },
      ],
    }));

    try {
      const result = await runDemoAction("pulse_survey");
      expect(result.ok).toBe(true);
      expect(result.surveyId).toBe("surv_rest_live_001");
    } finally {
      vi.restoreAllMocks();
    }
  });
});
