import { log } from "@/lib/log";
import type { RunFlashpointOrchestratorResult } from "@/lib/orchestrator";
import { hasPublishedSurveyReply } from "./parse";
import { FlashpointRestAccessError, isPublishedSurvey } from "./surveyData";

function publishLooksIncomplete(text: string): boolean {
  const normalized = text
    .replace(/\*\*|__/g, "")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ");
  return /\bnot (?:confirmed )?live\b|\bnot (?:yet )?(?:published|active)\b|did not go through|budget_exceeded|couldn't confirm|could not confirm|awaiting confirm|awaiting_publish_confirmation|still (?:a )?draft|treat it as not live|before the last confirmation|publish confirmation did not/i.test(
    normalized,
  );
}

/** Shared LIVE detection for pulse + open research orchestrator runs. */
export async function orchestratorPublishComplete(
  surveyId: string,
  result: RunFlashpointOrchestratorResult,
): Promise<boolean> {
  const survey = result.toolOutputs?.find(({ name }) => name === "tool_survey");
  const latestReply = survey?.content.split(/--- auto-confirm \d+ ---/).at(-1) ?? "";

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
    log.warn("flashpoint", "publish status unavailable", {
      surveyId,
      restDenied,
      error: String(error),
    });
    return false;
  }
}
