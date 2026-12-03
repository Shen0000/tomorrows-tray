import { randomUUID } from "node:crypto";
import { usesDemoShop } from "@/lib/demoMode";
import Anthropic from "@anthropic-ai/sdk";
import { log } from "@/lib/log";
import { prisma } from "../db";
import { getActiveCampaign, upsertLiveCampaign } from "../campaigns";
import { refreshPanelSnapshot } from "../analyticsSync";
import { isPublishedSurvey, OPEN_PANEL } from "../flashpoint/surveyData";
import { legacyResearchMode } from "../researchPolicy";
import type { ShopProfile } from "../shops";
import { listWasteLogsToday } from "../waste";
import { hasPublishedSurveyReply, parseOrchestratorArtifacts } from "../flashpoint/parse";
import { ORCHESTRATOR_MODEL } from "@/lib/orchestrator";
import { buildPrivateContext, choosePulseFocus } from "./privateContext";
import { runResearch } from "../flashpoint/runResearch";
import {
  baselineSystemPrompt,
  baselineUserGoal,
  finishPublishSystemPrompt,
  finishPublishUserGoal,
  prepNotesSystemPrompt,
  pulseSurveySystemPrompt,
  pulseSurveyUserGoal,
} from "./prompts";

export type CopilotAction =
  | "pulse_survey"
  | "neighborhood_baseline"
  | "prep_notes";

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

/** Design + SurveyCheck + up to two publish confirms (~$0.50 each). */
const PULSE_BUDGET = 2.0;
/** Resume confirm(s) only on an existing conversation_id. */
const PULSE_FINISH_BUDGET = 1.0;
const BASELINE_BUDGET = 0.7;

function researchArtifacts(
  result: Awaited<ReturnType<typeof runResearch>>,
  tool: "tool_survey" | "panel",
) {
  const output = result.toolOutputs?.find(({ name }) => name === tool);
  const artifacts = parseOrchestratorArtifacts(result.toolOutputs ? (output?.content ?? "") : result.output);
  return { ...artifacts, conversationId: output?.conversationId ?? artifacts.conversationId };
}

function publishLooksIncomplete(text: string): boolean {
  return /not live|budget_exceeded|couldn't confirm|could not confirm|awaiting confirm|not published|treat it as not live|before the last confirmation/i.test(
    text,
  );
}

async function publishComplete(surveyId: string, result: Awaited<ReturnType<typeof runResearch>>) {
  if (!result.toolOutputs) return !publishLooksIncomplete(result.output);
  const survey = result.toolOutputs.find(({ name }) => name === "tool_survey");
  const latestReply = survey?.content.split(/--- auto-confirm \d+ ---/).at(-1);
  if (latestReply && hasPublishedSurveyReply(latestReply)) return true;
  try {
    return await isPublishedSurvey(surveyId);
  } catch (error) {
    log.warn("copilot", "publish status unavailable", { surveyId, error: String(error) });
    return false;
  }
}

export async function runCopilotAction(
  action: CopilotAction,
  shop: ShopProfile,
): Promise<CopilotActionResult> {
  if (action !== "prep_notes" && legacyResearchMode() === "local") {
    return {
      action,
      ok: false,
      message: "Live survey and panel requests are disabled. Use Open research for a $0 plan and survey draft.",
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
    syntheticPanelId: shop.syntheticPanelId,
  });

  let result: CopilotActionResult;
  if (action === "pulse_survey") {
    result = await runPulseSurvey(shop);
  } else if (action === "neighborhood_baseline") {
    result = await runNeighborhoodBaseline(shop);
  } else if (action === "prep_notes") {
    result = await runPrepNotes(shop);
  } else {
    result = {
      action,
      ok: false,
      message: "Unknown action",
      spentUsdc: 0,
      budgetUsdc: 0,
      error: "Unknown action",
      code: "UNKNOWN_ACTION",
    };
  }

  log.info("copilot", "action done", {
    action: result.action,
    ok: result.ok,
    code: result.code,
    spentUsdc: result.spentUsdc,
    budgetUsdc: result.budgetUsdc,
    surveyId: result.surveyId,
    panelId: result.panelId,
    publicLinkUrl: result.publicLinkUrl,
    campaignId: result.campaignId,
    messagePreview: log.preview(result.message, 300),
  });
  return result;
}

async function runPulseSurvey(shop: ShopProfile): Promise<CopilotActionResult> {
  // If a prior run left publish mid-confirm, finish instead of spending on a redesign.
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
          "\n\nSaved as DRAFT. Click Generate pulse survey again to finish publish confirms (~$0.50–$1.00).",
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

async function runNeighborhoodBaseline(
  shop: ShopProfile,
): Promise<CopilotActionResult> {
  const surveyId = (await getActiveCampaign(shop.id))?.surveyId;
  if (!surveyId) {
    return {
      action: "neighborhood_baseline",
      ok: false,
      message: "Publish a pulse survey before running the synthetic baseline.",
      spentUsdc: 0,
      budgetUsdc: BASELINE_BUDGET,
      code: "NO_LIVE_SURVEY",
    };
  }

  try {
    const result = await runResearch({
      action: "baseline",
      flashpointTarget: { surveyId, zipCode: shop.zipCode },
      systemPrompt: baselineSystemPrompt(shop),
      userGoal: baselineUserGoal(shop, surveyId),
      maxBudgetUsdc: BASELINE_BUDGET,
      maxSteps: 12,
    });

    const { panelId, surveyId: reportedSurvey } = researchArtifacts(result, "panel");
    const base = {
      action: "neighborhood_baseline" as const,
      spentUsdc: result.spentUsdc,
      budgetUsdc: result.budgetUsdc,
      surveyId,
    };
    if (!panelId || panelId === OPEN_PANEL || (reportedSurvey && reportedSurvey !== surveyId)) {
      return {
        ...base,
        ok: false,
        message: "Flashpoint did not return a synthetic panel for this survey.",
        code: "NO_SYNTHETIC_PANEL",
      };
    }

    await prisma.shop.update({
      where: { id: shop.id },
      data: { syntheticPanelId: panelId, syntheticSurveyId: surveyId },
    });

    try {
      await refreshPanelSnapshot(shop.id, surveyId, panelId);
    } catch (err) {
      log.warn("copilot", "synthetic results pending", { surveyId, panelId, error: String(err) });
      return {
        ...base,
        ok: true,
        panelId,
        message: "Synthetic results pending. Use Sync analytics to check again.",
      };
    }

    return { ...base, ok: true, panelId, message: "Synthetic baseline synced." };
  } catch (err) {
    return budgetAwareError("neighborhood_baseline", err, BASELINE_BUDGET);
  }
}

async function runPrepNotes(shop: ShopProfile): Promise<CopilotActionResult> {
  const waste = await listWasteLogsToday(shop.id);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || legacyResearchMode() !== "paid") {
    log.info("copilot", "prep_notes: local fallback", {
      reason: !apiKey ? "missing_api_key" : legacyResearchMode(),
      wasteCount: waste.length,
    });
    const tips = buildLocalPrepFallback(waste);
    return {
      action: "prep_notes",
      ok: true,
      message: tips,
      spentUsdc: 0,
      budgetUsdc: 0,
    };
  }

  try {
    log.info("copilot", "prep_notes: calling Claude (no Flashpoint)");
    const anthropic = new Anthropic({ apiKey });
    const message = await anthropic.messages.create({
      model: ORCHESTRATOR_MODEL,
      max_tokens: 800,
      system: prepNotesSystemPrompt(shop),
      messages: [
        {
          role: "user",
          content: JSON.stringify({
            ask: "Recommend tomorrow’s prep changes and what evidence would justify them.",
            ...await buildPrivateContext(shop, waste),
          }),
        },
      ],
    });

    const text = message.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    return {
      action: "prep_notes",
      ok: true,
      message: text || buildLocalPrepFallback(waste),
      spentUsdc: 0,
      budgetUsdc: 0,
    };
  } catch (err) {
    log.warn("copilot", "prep_notes Claude failed — using fallback", {
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      action: "prep_notes",
      ok: true,
      message: buildLocalPrepFallback(waste),
      spentUsdc: 0,
      budgetUsdc: 0,
    };
  }
}

function buildLocalPrepFallback(
  waste: { itemName: string; status: string; quantity: number }[],
): string {
  if (!waste.length) {
    return [
      "• No waste logged today — keep standard prep.",
      "• Log sellouts and closing leftovers to establish a prep baseline.",
    ].join("\n");
  }

  const soldOut = waste.filter((w) => w.status === "SOLD_OUT");
  const leftover = waste.filter((w) => w.status === "LEFTOVER");
  const lines: string[] = [];
  for (const w of soldOut) {
    lines.push(
      `• Bake more ${w.itemName} tomorrow (sold out x${w.quantity} today).`,
    );
  }
  for (const w of leftover) {
    lines.push(
      `• Cut ${w.itemName} prep (~${w.quantity} leftover) or push via 4pm promo.`,
    );
  }
  lines.push("• Re-check QR pulse vs synthetic baseline before weekend prep.");
  return lines.join("\n");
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
