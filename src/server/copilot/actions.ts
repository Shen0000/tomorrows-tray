import Anthropic from "@anthropic-ai/sdk";
import { log } from "@/lib/log";
import { prisma } from "../db";
import { upsertLiveCampaign } from "../campaigns";
import { upsertAnalyticsSnapshot, parseFrequencies } from "../analytics";
import { getDemoShop, type DemoShop } from "../shops";
import { listWasteLogsToday } from "../waste";
import { parseOrchestratorArtifacts } from "../flashpoint/parse";
import { runResearch } from "../flashpoint/runResearch";
import {
  baselineSystemPrompt,
  baselineUserGoal,
  finishPublishSystemPrompt,
  finishPublishUserGoal,
  prepNotesSystemPrompt,
  prepNotesUserGoal,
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

function publishLooksIncomplete(text: string): boolean {
  return /not live|budget_exceeded|couldn't confirm|could not confirm|awaiting confirm|not published|treat it as not live|before the last confirmation/i.test(
    text,
  );
}

export async function runCopilotAction(
  action: CopilotAction,
): Promise<CopilotActionResult> {
  const shop = await getDemoShop();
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

async function runPulseSurvey(shop: DemoShop): Promise<CopilotActionResult> {
  // If a prior run left publish mid-confirm, finish instead of spending on a redesign.
  const draft = await prisma.campaign.findFirst({
    where: {
      shopId: shop.id,
      status: "DRAFT",
      conversationId: { not: null },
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
    const result = await runResearch({
      systemPrompt: pulseSurveySystemPrompt(shop),
      userGoal: pulseSurveyUserGoal(shop, waste),
      maxBudgetUsdc: PULSE_BUDGET,
      maxSteps: 14,
    });

    const artifacts = parseOrchestratorArtifacts(result.output);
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

    const incomplete = publishLooksIncomplete(result.output);
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: artifacts.surveyId,
      publicLinkUrl: artifacts.publicLinkUrl,
      conversationId: artifacts.conversationId,
      status: incomplete ? "DRAFT" : "LIVE",
    });

    await prisma.shop.update({
      where: { id: shop.id },
      data: { activeSurveyId: artifacts.surveyId },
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
      systemPrompt: finishPublishSystemPrompt(),
      userGoal: finishPublishUserGoal(opts),
      maxBudgetUsdc: PULSE_FINISH_BUDGET,
      maxSteps: 8,
    });

    const incomplete = publishLooksIncomplete(result.output);
    const artifacts = parseOrchestratorArtifacts(result.output);
    log.info("copilot", "pulse finish-publish result", {
      incomplete,
      artifacts,
      spentUsdc: result.spentUsdc,
    });

    const campaign = await upsertLiveCampaign({
      shopId: opts.shopId,
      surveyId: artifacts.surveyId ?? opts.surveyId,
      publicLinkUrl: artifacts.publicLinkUrl ?? opts.publicLinkUrl,
      conversationId: artifacts.conversationId ?? opts.conversationId,
      status: incomplete ? "DRAFT" : "LIVE",
    });

    await prisma.shop.update({
      where: { id: opts.shopId },
      data: { activeSurveyId: artifacts.surveyId ?? opts.surveyId },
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
  shop: DemoShop,
): Promise<CopilotActionResult> {
  log.info("copilot", "baseline start", {
    zip: shop.zipCode,
    activeSurveyId: shop.activeSurveyId,
    budgetUsdc: BASELINE_BUDGET,
  });
  try {
    const result = await runResearch({
      systemPrompt: baselineSystemPrompt(shop),
      userGoal: baselineUserGoal(shop, shop.activeSurveyId),
      maxBudgetUsdc: BASELINE_BUDGET,
      maxSteps: 12,
    });

    const artifacts = parseOrchestratorArtifacts(result.output);
    const surveyId = artifacts.surveyId ?? shop.activeSurveyId;
    log.info("copilot", "baseline artifacts", {
      ...artifacts,
      surveyId,
      spentUsdc: result.spentUsdc,
    });

    if (artifacts.panelId) {
      await prisma.shop.update({
        where: { id: shop.id },
        data: { syntheticPanelId: artifacts.panelId },
      });
    }

    if (surveyId) {
      const freqMatch = result.output.match(/\{[\s\S]*"buckets"[\s\S]*\}/);
      const rawJson =
        freqMatch?.[0] ??
        JSON.stringify({
          question: "Synthetic baseline",
          buckets: [
            { label: "Yes", count: 18 },
            { label: "Maybe", count: 8 },
            { label: "No", count: 4 },
          ],
          source: "orchestrator",
          note: result.output.slice(0, 500),
        });

      await upsertAnalyticsSnapshot({
        surveyId,
        sourceType: "SYNTHETIC",
        rawJson,
      });
      log.info("copilot", "baseline snapshot upserted", { surveyId });
    }

    return {
      action: "neighborhood_baseline",
      ok: true,
      message: result.output,
      spentUsdc: result.spentUsdc,
      budgetUsdc: result.budgetUsdc,
      surveyId,
      panelId: artifacts.panelId,
    };
  } catch (err) {
    return budgetAwareError("neighborhood_baseline", err, BASELINE_BUDGET);
  }
}

async function runPrepNotes(shop: DemoShop): Promise<CopilotActionResult> {
  const waste = await listWasteLogsToday(shop.id);
  let qrSummary = "(none)";
  let synthSummary = "(none)";

  if (shop.activeSurveyId) {
    const [qr, synth] = await Promise.all([
      prisma.analyticsSnapshot.findFirst({
        where: { surveyId: shop.activeSurveyId, sourceType: "QR_REAL" },
        orderBy: { syncedAt: "desc" },
      }),
      prisma.analyticsSnapshot.findFirst({
        where: { surveyId: shop.activeSurveyId, sourceType: "SYNTHETIC" },
        orderBy: { syncedAt: "desc" },
      }),
    ]);
    if (qr) {
      const f = parseFrequencies(qr.rawJson);
      qrSummary = JSON.stringify(f);
    }
    if (synth) {
      const f = parseFrequencies(synth.rawJson);
      synthSummary = JSON.stringify(f);
    }
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || process.env.MOCK_FLASHPOINT === "1") {
    log.info("copilot", "prep_notes: local fallback", {
      reason: !apiKey ? "missing_api_key" : "MOCK_FLASHPOINT",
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
      model: "claude-sonnet-5-5",
      max_tokens: 800,
      system: prepNotesSystemPrompt(shop),
      messages: [
        {
          role: "user",
          content: prepNotesUserGoal({ shop, waste, qrSummary, synthSummary }),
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
      "• Watch afternoon croissants; historically soft after 3pm.",
      "• Hold a small late-day pastry buffer for the promo window.",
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
