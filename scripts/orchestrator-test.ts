/**
 * Manual orchestrator smoke: Claude + Flashpoint MCP + x402.
 *
 * Requires WALLET_PRIVATE_KEY and ANTHROPIC_API_KEY in .env
 * Run: npm run orchestrator_test
 */
import { config as loadEnv } from "dotenv";
import { runFlashpointOrchestrator } from "../src/lib/orchestrator.js";

loadEnv();

async function main(): Promise<void> {
  console.log("Flashpoint orchestrator test\n");

  if (!process.env.WALLET_PRIVATE_KEY) {
    throw new Error("WALLET_PRIVATE_KEY missing — copy .env.example to .env");
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY missing — add it to .env");
  }

  const result = await runFlashpointOrchestrator({
    systemPrompt: "You are a research agent.",
    userGoal: "Get demographics for Amherst, MA and summarize.",
    maxBudgetUsdc: 0.25,
    maxSteps: 8,
    onStepLog: (step) => {
      console.log(
        `[step ${step.step}] ${step.kind}` +
          (step.toolName ? ` · ${step.toolName}` : "") +
          (step.isError ? " · ERROR" : "") +
          (step.chargedUsdc != null ? ` · $${step.chargedUsdc}` : "") +
          (step.stopReason ? ` · stop=${step.stopReason}` : ""),
      );
      if (step.textPreview) {
        console.log(`  ${step.textPreview.replace(/\n/g, "\n  ").slice(0, 300)}`);
      }
    },
  });

  console.log("\n--- result ---");
  console.log(result.output);
  console.log("\n--- spend ---");
  console.log({
    spentUsdc: result.spentUsdc,
    budgetUsdc: result.budgetUsdc,
    stepsUsed: result.stepsUsed,
  });
}

main().catch((err) => {
  console.error("\n✗ orchestrator_test failed:");
  console.error(err);
  process.exit(1);
});
