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
  action: "pulse" | "finish_publish" | "open_research";
  /** Flashpoint-facing tool_survey brief for the first scoped call. */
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
  if (opts.action === "open_research" || opts.action === "finish_publish") {
    const surveyId = opts.flashpointTarget?.surveyId ?? `research_mock_${Date.now()}`;
    const conversationId = opts.flashpointTarget?.conversationId ?? `conv_${surveyId}`;
    const publicUrl = `https://flashpoint.ai/s/${surveyId}`;
    return {
      output: [
        "The survey is LIVE.",
        `survey_id: ${surveyId}`,
        `conversation_id: ${conversationId}`,
        `status: active`,
        `Public link: ${publicUrl}`,
      ].join("\n"),
      spentUsdc: 0,
      budgetUsdc: opts.maxBudgetUsdc,
      stepsUsed: 2,
      toolOutputs: [
        {
          name: "tool_survey",
          conversationId,
          content: JSON.stringify({
            survey_id: surveyId,
            conversation_id: conversationId,
            status: "active",
            public_url: publicUrl,
            message: "Published.",
          }),
        },
      ],
    };
  }
  return { ...pulseFixture, spentUsdc: 0, budgetUsdc: opts.maxBudgetUsdc };
}

function scopeResearchTools(options: ResearchOptions): NonNullable<RunFlashpointOrchestratorOptions["scopedTools"]> {
  const target = options.flashpointTarget;
  switch (options.action) {
    case "pulse":
      return {
        names: ["tool_survey"],
        inputFor: (_name, completed) =>
          completed.length === 0
            ? { brief: options.toolBrief?.trim() || options.userGoal }
            : null,
      };
    case "open_research":
      return {
        names: ["tool_survey"],
        // First call: forced build brief. Later Claude calls: free rein within budget.
        inputFor: (_name, completed) =>
          completed.length === 0
            ? { brief: options.toolBrief?.trim() || options.userGoal }
            : "claude",
      };
    case "finish_publish":
      if (!target?.conversationId) throw new Error("A saved publish conversation is required.");
      return {
        names: ["tool_survey"],
        inputFor: (_name, completed) =>
          completed.length === 0
            ? {
                brief: FLASHPOINT_PUBLISH_CONFIRM_BRIEF,
                survey_id: target.surveyId,
                conversation_id: target.conversationId,
              }
            : "claude",
      };
  }
}

function defaultRunner(): ResearchRunner {
  if (process.env.MOCK_FLASHPOINT === "1") {
    return mockResearchRunner;
  }
  return (options) => runFlashpointOrchestrator({
    ...options,
    maxConfirms: options.maxConfirms ?? 3,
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
    action: opts.action,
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
    action: opts.action,
    spentUsdc: result.spentUsdc,
    stepsUsed: result.stepsUsed,
    outputPreview: log.preview(result.output, 240),
  });
  return result;
}
