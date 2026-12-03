import {
  runFlashpointOrchestrator,
  type RunFlashpointOrchestratorOptions,
  type RunFlashpointOrchestratorResult,
} from "@/lib/orchestrator";
import { log } from "@/lib/log";
import pulseFixture from "./__fixtures__/orchestrator-pulse.json";
import baselineFixture from "./__fixtures__/orchestrator-baseline.json";

export type ResearchRunner = (
  opts: RunFlashpointOrchestratorOptions,
) => Promise<RunFlashpointOrchestratorResult>;

async function mockResearchRunner(
  opts: RunFlashpointOrchestratorOptions,
): Promise<RunFlashpointOrchestratorResult> {
  const blob = `${opts.systemPrompt}\n${opts.userGoal}`;
  let kind = "pulse";
  let result: RunFlashpointOrchestratorResult = pulseFixture;
  if (/synthetic|baseline|demographics|panel/i.test(blob)) {
    kind = "baseline";
    result = baselineFixture;
  } else if (/sync|frequencies|response_id/i.test(blob)) {
    kind = "sync";
    result = {
      output: JSON.stringify({
        question: "Would you buy a late-day pastry deal?",
        buckets: [
          { label: "Yes", count: 3 },
          { label: "Maybe", count: 1 },
          { label: "No", count: 0 },
        ],
        responses: [{ response_id: "resp_mock_e2e_001" }],
      }),
      spentUsdc: 0,
      budgetUsdc: opts.maxBudgetUsdc,
      stepsUsed: 1,
    };
  }
  log.info("research", "MOCK_FLASHPOINT fixture", {
    kind,
    maxBudgetUsdc: opts.maxBudgetUsdc,
  });
  return result;
}

function defaultRunner(): ResearchRunner {
  if (process.env.MOCK_FLASHPOINT === "1") {
    return mockResearchRunner;
  }
  return runFlashpointOrchestrator;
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
  opts: RunFlashpointOrchestratorOptions,
): Promise<RunFlashpointOrchestratorResult> {
  const mocked = process.env.MOCK_FLASHPOINT === "1";
  log.info("research", "runResearch", {
    mocked,
    maxBudgetUsdc: opts.maxBudgetUsdc,
    maxSteps: opts.maxSteps,
    goalPreview: log.preview(opts.userGoal, 200),
  });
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
