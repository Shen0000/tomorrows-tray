import { randomUUID } from "node:crypto";
import { usesDemoShop } from "@/lib/demoMode";
import { log } from "@/lib/log";
import { prisma } from "../db";
import { upsertLiveCampaign } from "../campaigns";
import {
  FlashpointRestAccessError,
  isPublishedSurvey,
} from "../flashpoint/surveyData";
import { legacyResearchMode } from "../researchPolicy";
import type { ShopProfile } from "../shops";
import { listWasteLogsToday } from "../waste";
import { hasPublishedSurveyReply, parseOrchestratorArtifacts } from "../flashpoint/parse";
import { choosePulseFocus } from "./privateContext";
import { runResearch } from "../flashpoint/runResearch";
import {
  finishPublishSystemPrompt,
  finishPublishUserGoal,
  pulseSurveySystemPrompt,
  pulseSurveyToolBrief,
  pulseSurveyUserGoal,
} from "./prompts";

export type CopilotAction = "pulse_survey";

export type CopilotActionResult = {
  action: CopilotAction;
  ok: boolean;
  message: string;
  spentUsdc: number;
  budgetUsdc: number;
  surveyId?: string | null;
  panelId?: string | null;
  publicLinkUrl?: string | null;
  campaignId?: string | null;
  error?: string;
  code?: string;
};

/** Design + SurveyCheck + up to three publish confirms (~$0.50 each). */
const PULSE_BUDGET = 2.5;
/** Resume confirms on an existing conversation_id (stacked Flashpoint gates). */
const PULSE_FINISH_BUDGET = 1.5;

function researchArtifacts(
  result: Awaited<ReturnType<typeof runResearch>>,
  tool: "tool_survey",
) {
  const output = result.toolOutputs?.find(({ name }) => name === tool);
  const combined = [output?.content, result.output].filter(Boolean).join("\n\n");
  const artifacts = parseOrchestratorArtifacts(combined || result.output);
  return { ...artifacts, conversationId: output?.conversationId ?? artifacts.conversationId };
}

function publishLooksIncomplete(text: string): boolean {
  const normalized = text
    .replace(/\*\*|__/g, "")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ");
  // Require "not" near live/published so "**LIVE**" alone is not treated as incomplete.
  return /\bnot (?:confirmed )?live\b|\bnot (?:yet )?(?:published|active)\b|did not go through|budget_exceeded|couldn't confirm|could not confirm|awaiting confirm|awaiting_publish_confirmation|still (?:a )?draft|treat it as not live|before the last confirmation|publish confirmation did not/i.test(
    normalized,
  );
}

async function publishComplete(surveyId: string, result: Awaited<ReturnType<typeof runResearch>>) {
  const survey = result.toolOutputs?.find(({ name }) => name === "tool_survey");
  const latestReply = survey?.content.split(/--- auto-confirm \d+ ---/).at(-1) ?? "";

  // Prefer Claude's final summary — it sees the unwrapped confirm chain.
  if (publishLooksIncomplete(result.output)) return false;
  if (hasPublishedSurveyReply(result.output) || hasPublishedSurveyReply(latestReply)) {
    return true;
  }
  if (!result.toolOutputs) return false;
  if (publishLooksIncomplete(latestReply)) return false;

  try {
    return await isPublishedSurvey(surveyId);
  } catch (error) {
    const restDenied = error instanceof FlashpointRestAccessError;
    log.warn("copilot", "publish status unavailable", {
      surveyId,
      restDenied,
      error: String(error),
    });
    // Never soft-accept LIVE from a public URL alone — wallet REST 401 is common and
    // a draft survey already has a flashpointopinions.com link.
    return false;
  }
}

export async function runCopilotAction(
  action: CopilotAction,
  shop: ShopProfile,
): Promise<CopilotActionResult> {
  if (legacyResearchMode() === "local") {
    return {
      action,
      ok: false,
      message: "Live survey requests are disabled. Use Open research for a $0 plan and survey draft.",
      spentUsdc: 0,
      budgetUsdc: 0,
      code: "PAID_RESEARCH_DISABLED",
    };
  }

  log.info("copilot", "action start", {
    action,
    shopId: shop.id,
    shopName: shop.name,
    activeSurveyId: shop.activeSurveyId,
  });

  const result = action === "pulse_survey"
    ? await runPulseSurvey(shop)
    : {
        action,
        ok: false,
        message: "Unknown action",
        spentUsdc: 0,
        budgetUsdc: 0,
        error: "Unknown action",
        code: "UNKNOWN_ACTION",
      };

  log.info("copilot", "action done", {
    action: result.action,
    ok: result.ok,
    code: result.code,
    spentUsdc: result.spentUsdc,
    budgetUsdc: result.budgetUsdc,
    surveyId: result.surveyId,
    publicLinkUrl: result.publicLinkUrl,
    campaignId: result.campaignId,
    messagePreview: log.preview(result.message, 300),
  });
  return result;
}

async function runPulseSurvey(shop: ShopProfile): Promise<CopilotActionResult> {
  const demo = usesDemoShop();
  const draft = await prisma.campaign.findFirst({
    where: {
      shopId: shop.id,
      status: "DRAFT",
      conversationId: { not: null },
      ...(demo ? {} : { claimKey: { not: null } }),
    },
    orderBy: { createdAt: "desc" },
  });

  if (draft?.conversationId && draft.surveyId) {
    log.info("copilot", "pulse: resuming DRAFT publish confirm", {
      campaignId: draft.id,
      surveyId: draft.surveyId,
      conversationId: draft.conversationId,
      publicLinkUrl: draft.publicLinkUrl,
    });
    return finishPulsePublish({
      shopId: shop.id,
      surveyId: draft.surveyId,
      conversationId: draft.conversationId,
      publicLinkUrl: draft.publicLinkUrl,
    });
  }

  const waste = await listWasteLogsToday(shop.id);
  log.info("copilot", "pulse: starting new survey", {
    wasteCount: waste.length,
    budgetUsdc: PULSE_BUDGET,
    waste: waste.map((w) => ({
      item: w.itemName,
      status: w.status,
      qty: w.quantity,
    })),
  });

  try {
    const claimKey = demo ? undefined : randomUUID();
    const focus = await choosePulseFocus(shop, waste);
    const result = await runResearch({
      action: "pulse",
      systemPrompt: pulseSurveySystemPrompt(shop, claimKey),
      userGoal: pulseSurveyUserGoal(shop, waste, focus),
      toolBrief: pulseSurveyToolBrief(shop, waste, focus, claimKey),
      maxBudgetUsdc: PULSE_BUDGET,
      maxSteps: 14,
    });

    const artifacts = researchArtifacts(result, "tool_survey");
    log.info("copilot", "pulse: parsed artifacts", {
      ...artifacts,
      spentUsdc: result.spentUsdc,
      stepsUsed: result.stepsUsed,
    });

    if (!artifacts.surveyId || !artifacts.publicLinkUrl) {
      log.warn("copilot", "pulse: parse failed — missing survey_id or URL");
      return {
        action: "pulse_survey",
        ok: false,
        message: result.output || "Pulse survey finished without survey_id/URL",
        spentUsdc: result.spentUsdc,
        budgetUsdc: result.budgetUsdc,
        error: "Missing survey_id or public URL in orchestrator output",
        code: "PARSE_FAILED",
      };
    }

    const incomplete = !(await publishComplete(artifacts.surveyId, result));
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: artifacts.surveyId,
      publicLinkUrl: artifacts.publicLinkUrl,
      conversationId: artifacts.conversationId,
      claimKey,
      status: incomplete ? "DRAFT" : "LIVE",
    });

    log.info("copilot", "pulse: campaign persisted", {
      campaignId: campaign.id,
      status: campaign.status,
      incomplete,
    });

    if (incomplete) {
      return {
        action: "pulse_survey",
        ok: false,
        message:
          result.output +
          "\n\nSaved as DRAFT. Click Generate pulse survey again to finish publish confirms (~$0.50–$1.50).",
        spentUsdc: result.spentUsdc,
        budgetUsdc: result.budgetUsdc,
        surveyId: artifacts.surveyId,
        publicLinkUrl: artifacts.publicLinkUrl,
        campaignId: campaign.id,
        error: "Publish confirm incomplete — re-run pulse to confirm",
        code: "NEEDS_PUBLISH_CONFIRM",
      };
    }

    return {
      action: "pulse_survey",
      ok: true,
      message: result.output,
      spentUsdc: result.spentUsdc,
      budgetUsdc: result.budgetUsdc,
      surveyId: artifacts.surveyId,
      publicLinkUrl: artifacts.publicLinkUrl,
      campaignId: campaign.id,
    };
  } catch (err) {
    return budgetAwareError("pulse_survey", err, PULSE_BUDGET);
  }
}

async function finishPulsePublish(opts: {
  shopId: string;
  surveyId: string;
  conversationId: string;
  publicLinkUrl: string;
}): Promise<CopilotActionResult> {
  log.info("copilot", "pulse finish-publish start", {
    ...opts,
    budgetUsdc: PULSE_FINISH_BUDGET,
  });
  try {
    const result = await runResearch({
      action: "finish_publish",
      flashpointTarget: opts,
      systemPrompt: finishPublishSystemPrompt(),
      userGoal: finishPublishUserGoal(opts),
      maxBudgetUsdc: PULSE_FINISH_BUDGET,
      maxSteps: 8,
    });

    const incomplete = !(await publishComplete(opts.surveyId, result));
    const artifacts = researchArtifacts(result, "tool_survey");
    log.info("copilot", "pulse finish-publish result", {
      incomplete,
      artifacts,
      spentUsdc: result.spentUsdc,
    });

    const campaign = await upsertLiveCampaign({
      shopId: opts.shopId,
      surveyId: opts.surveyId,
      publicLinkUrl: artifacts.publicLinkUrl ?? opts.publicLinkUrl,
      conversationId: artifacts.conversationId ?? opts.conversationId,
      status: incomplete ? "DRAFT" : "LIVE",
    });

    if (incomplete) {
      return {
        action: "pulse_survey",
        ok: false,
        message: result.output,
        spentUsdc: result.spentUsdc,
        budgetUsdc: result.budgetUsdc,
        surveyId: campaign.surveyId,
        publicLinkUrl: campaign.publicLinkUrl,
        campaignId: campaign.id,
        error: "Still awaiting publish confirm",
        code: "NEEDS_PUBLISH_CONFIRM",
      };
    }

    return {
      action: "pulse_survey",
      ok: true,
      message: result.output,
      spentUsdc: result.spentUsdc,
      budgetUsdc: result.budgetUsdc,
      surveyId: campaign.surveyId,
      publicLinkUrl: campaign.publicLinkUrl,
      campaignId: campaign.id,
    };
  } catch (err) {
    return budgetAwareError("pulse_survey", err, PULSE_FINISH_BUDGET);
  }
}

function budgetAwareError(
  action: CopilotAction,
  err: unknown,
  budgetUsdc: number,
): CopilotActionResult {
  const message = err instanceof Error ? err.message : String(err);
  const isBudget =
    /budget/i.test(message) ||
    /maxBudget/i.test(message) ||
    /402/.test(message);

  log.error("copilot", "action error", {
    action,
    code: isBudget ? "BUDGET_EXCEEDED" : "ORCHESTRATOR_ERROR",
    budgetUsdc,
    message,
  });

  return {
    action,
    ok: false,
    message,
    spentUsdc: 0,
    budgetUsdc,
    error: message,
    code: isBudget ? "BUDGET_EXCEEDED" : "ORCHESTRATOR_ERROR",
  };
}
