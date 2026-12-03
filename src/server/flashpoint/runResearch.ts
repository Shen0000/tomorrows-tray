import {
  runFlashpointOrchestrator,
  type RunFlashpointOrchestratorOptions,
  type RunFlashpointOrchestratorResult,
} from "@/lib/orchestrator";
import { FLASHPOINT_PUBLISH_CONFIRM_BRIEF } from "@/lib/flashpointConfirm";
import { log } from "@/lib/log";
import { legacyResearchMode } from "../researchPolicy";
import { reserveDemoBudget } from "./demoBudget";
import pulseFixture from "./__fixtures__/orchestrator-pulse.json";

type ResearchOptions = RunFlashpointOrchestratorOptions & {
  action: "pulse" | "finish_publish";
  /** Flashpoint-facing tool_survey brief for scoped pulse runs (not the Claude system prompt). */
  toolBrief?: string;
  flashpointTarget?: {
    surveyId: string;
    conversationId?: string;
  };
};

export type ResearchRunner = (
  opts: ResearchOptions,
) => Promise<RunFlashpointOrchestratorResult>;

async function mockResearchRunner(
  opts: ResearchOptions,
): Promise<RunFlashpointOrchestratorResult> {
  return { ...pulseFixture, spentUsdc: 0, budgetUsdc: opts.maxBudgetUsdc };
}

function scopeResearchTools(options: ResearchOptions): NonNullable<RunFlashpointOrchestratorOptions["scopedTools"]> {
  const target = options.flashpointTarget;
  switch (options.action) {
    case "pulse":
      return {
        names: ["tool_survey"],
        inputFor: () => ({
          brief: options.toolBrief?.trim() || options.userGoal,
        }),
      };
    case "finish_publish":
      if (!target?.conversationId) throw new Error("A saved publish conversation is required.");
      return {
        names: ["tool_survey"],
        inputFor: () => ({
          brief: FLASHPOINT_PUBLISH_CONFIRM_BRIEF,
          survey_id: target.surveyId,
          conversation_id: target.conversationId,
        }),
      };
  }
}

function defaultRunner(): ResearchRunner {
  if (process.env.MOCK_FLASHPOINT === "1") {
    return mockResearchRunner;
  }
  return (options) => runFlashpointOrchestrator({
    ...options,
    scopedTools: scopeResearchTools(options),
  });
}

let researchRunner: ResearchRunner = defaultRunner();

/** Inject a test double so API/unit tests never spend USDC. */
export function setResearchRunner(runner: ResearchRunner): void {
  researchRunner = runner;
}

export function resetResearchRunner(): void {
  researchRunner = defaultRunner();
}

export function getResearchRunner(): ResearchRunner {
  return researchRunner;
}

export async function runResearch(
  opts: ResearchOptions,
): Promise<RunFlashpointOrchestratorResult> {
  const mocked = process.env.MOCK_FLASHPOINT === "1";
  log.info("research", "runResearch", {
    mocked,
    maxBudgetUsdc: opts.maxBudgetUsdc,
    maxSteps: opts.maxSteps,
    goalPreview: log.preview(opts.userGoal, 200),
  });
  if (!mocked) {
    if (legacyResearchMode() !== "paid") throw new Error("Paid research is disabled.");
    await reserveDemoBudget(opts.maxBudgetUsdc);
  }
  const started = Date.now();
  const result = await researchRunner(opts);
  log.info("research", "runResearch finished", {
    ms: Date.now() - started,
    spentUsdc: result.spentUsdc,
    stepsUsed: result.stepsUsed,
    outputPreview: log.preview(result.output, 240),
  });
  return result;
}
