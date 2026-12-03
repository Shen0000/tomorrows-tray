import {
  runFlashpointOrchestrator,
  type RunFlashpointOrchestratorOptions,
  type RunFlashpointOrchestratorResult,
} from "@/lib/orchestrator";
import { log } from "@/lib/log";
import { legacyResearchMode } from "../researchPolicy";
import { reserveDemoBudget } from "./demoBudget";
import pulseFixture from "./__fixtures__/orchestrator-pulse.json";
import baselineFixture from "./__fixtures__/orchestrator-baseline.json";

type ResearchOptions = RunFlashpointOrchestratorOptions & {
  action: "pulse" | "finish_publish" | "baseline";
  flashpointTarget?: {
    surveyId: string;
    conversationId?: string;
    zipCode?: string;
  };
};

export type ResearchRunner = (
  opts: ResearchOptions,
) => Promise<RunFlashpointOrchestratorResult>;

async function mockResearchRunner(
  opts: ResearchOptions,
): Promise<RunFlashpointOrchestratorResult> {
  const fixture = opts.action === "baseline" ? baselineFixture : pulseFixture;
  return { ...fixture, spentUsdc: 0, budgetUsdc: opts.maxBudgetUsdc };
}

function scopeResearchTools(options: ResearchOptions): NonNullable<RunFlashpointOrchestratorOptions["scopedTools"]> {
  const target = options.flashpointTarget;
  switch (options.action) {
    case "pulse":
      return {
        names: ["tool_survey"],
        inputFor: () => ({ brief: `${options.systemPrompt}\n\n${options.userGoal}` }),
      };
    case "finish_publish":
      if (!target?.conversationId) throw new Error("A saved publish conversation is required.");
      return {
        names: ["tool_survey"],
        inputFor: () => ({
          brief: "confirm",
          survey_id: target.surveyId,
          conversation_id: target.conversationId,
        }),
      };
    case "baseline":
      if (!target?.zipCode) throw new Error("A live survey and ZIP code are required.");
      return {
        names: ["demographics", "panel"],
        inputFor: (name, completed) => {
          if (name === "demographics") return { location: target.zipCode };
          const demographics = completed.find((result) => result.name === "demographics");
          if (!demographics) return null;
          return {
            action: "create_and_run",
            name: "ShelfPulse neighborhood baseline",
            num_respondents: 30,
            survey_id: target.surveyId,
            research_objective: "Compare local synthetic demand patterns with a counter survey.",
            context: demographics.content.slice(0, 12_000),
          };
        },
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
