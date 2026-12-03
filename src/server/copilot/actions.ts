import { log } from "@/lib/log";
import type { OrchestratorStepLog } from "@/lib/orchestrator";
import type { FlashpointToolResultSummary } from "@/lib/researchTypes";
import { prisma } from "../db";
import { upsertLiveCampaign } from "../campaigns";
import { legacyResearchMode } from "../researchPolicy";
import type { ShopProfile } from "../shops";
import { listWasteLogsToday } from "../waste";
import { parseOrchestratorArtifacts } from "../flashpoint/parse";
import { orchestratorPublishComplete } from "../flashpoint/publishEvidence";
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
  flashpointCalls?: FlashpointToolResultSummary[];
  error?: string;
  code?: string;
};

/** Design + SurveyCheck + up to three publish confirms (~$0.50 each). */
const PULSE_BUDGET = 2.5;
/** Resume confirms on an existing conversation_id (stacked Flashpoint gates). */
const PULSE_FINISH_BUDGET = 1.5;

type CompletedPulse = {
  spentUsdc: number;
  surveyId: string | null;
  conversationId: string | null;
};

function researchArtifacts(
  result: Awaited<ReturnType<typeof runResearch>>,
  tool: "tool_survey",
) {
  const output = result.toolOutputs?.find(({ name }) => name === tool);
  const combined = [output?.content, result.output].filter(Boolean).join("\n\n");
  const artifacts = parseOrchestratorArtifacts(combined || result.output);
  return { ...artifacts, conversationId: output?.conversationId ?? artifacts.conversationId };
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

  const flashpointCalls: FlashpointToolResultSummary[] = [];
  function recordToolResult(step: OrchestratorStepLog) {
    if (step.kind === "tool_result" && step.toolName === "tool_survey") {
      flashpointCalls.push({ step: step.step, chargedUsdc: step.chargedUsdc, isError: step.isError });
    }
  }

  const result = action === "pulse_survey"
    ? await runPulseSurvey(shop, recordToolResult)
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
  return { ...result, flashpointCalls };
}

async function runPulseSurvey(
  shop: ShopProfile,
  onStepLog: (step: OrchestratorStepLog) => void,
): Promise<CopilotActionResult> {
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
    }, onStepLog);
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

  let completedPulse: CompletedPulse | undefined;
  try {
    const focus = await choosePulseFocus(shop, waste);
    const result = await runResearch({
      action: "pulse",
      systemPrompt: pulseSurveySystemPrompt(shop),
      userGoal: pulseSurveyUserGoal(shop, waste, focus),
      toolBrief: pulseSurveyToolBrief(shop, waste, focus),
      maxBudgetUsdc: PULSE_BUDGET,
      maxSteps: 14,
      onStepLog,
    });

    const artifacts = researchArtifacts(result, "tool_survey");
    completedPulse = {
      spentUsdc: result.spentUsdc,
      surveyId: artifacts.surveyId,
      conversationId: artifacts.conversationId,
    };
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

    const incomplete = !(await orchestratorPublishComplete(artifacts.surveyId, result));
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: artifacts.surveyId,
      publicLinkUrl: artifacts.publicLinkUrl,
      conversationId: artifacts.conversationId,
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
    return budgetAwareError("pulse_survey", err, PULSE_BUDGET, completedPulse);
  }
}

async function finishPulsePublish(opts: {
  shopId: string;
  surveyId: string;
  conversationId: string;
  publicLinkUrl: string;
}, onStepLog: (step: OrchestratorStepLog) => void): Promise<CopilotActionResult> {
  log.info("copilot", "pulse finish-publish start", {
    ...opts,
    budgetUsdc: PULSE_FINISH_BUDGET,
  });
  let completedPulse: CompletedPulse | undefined;
  try {
    const result = await runResearch({
      action: "finish_publish",
      flashpointTarget: opts,
      systemPrompt: finishPublishSystemPrompt(),
      userGoal: finishPublishUserGoal(opts),
      maxBudgetUsdc: PULSE_FINISH_BUDGET,
      maxSteps: 8,
      onStepLog,
    });

    completedPulse = {
      spentUsdc: result.spentUsdc,
      surveyId: opts.surveyId,
      conversationId: opts.conversationId,
    };
    const incomplete = !(await orchestratorPublishComplete(opts.surveyId, result));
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
    return budgetAwareError("pulse_survey", err, PULSE_FINISH_BUDGET, completedPulse);
  }
}

function budgetAwareError(
  action: CopilotAction,
  err: unknown,
  budgetUsdc: number,
  completedPulse?: CompletedPulse,
): CopilotActionResult {
  const message = err instanceof Error ? err.message : String(err);
  if (completedPulse) {
    log.error("copilot", "pulse result could not be saved", { action, ...completedPulse, message });
    return {
      action,
      ok: false,
      message: "Flashpoint finished, but Tomorrow's Tray could not save the survey. Check the existing survey in Flashpoint before starting another paid run.",
      spentUsdc: completedPulse.spentUsdc,
      budgetUsdc,
      code: "SURVEY_SAVE_FAILED",
    };
  }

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
