/**
 * Project-agnostic Claude orchestrator over Flashpoint MCP tools.
 * Server-side only — never import from client bundles or NEXT_PUBLIC_* code.
 */
import Anthropic from "@anthropic-ai/sdk";
import type {
  ContentBlock,
  MessageParam,
  ToolResultBlockParam,
  ToolUseBlock,
} from "@anthropic-ai/sdk/resources/messages/messages.js";
import {
  FlashpointMCPClient,
  type AnthropicTool,
} from "./flashpointClient.js";

export const ORCHESTRATOR_MODEL = "claude-sonnet-5-5";

const FLASHPOINT_POLICY_APPENDIX = `
## Flashpoint MCP operating rules
- You have Flashpoint tools loaded dynamically from the MCP server. Prefer direct tools over \`chat\`.
- ALL survey work (design, quotas, SurveyCheck, publish, paid recruitment, analysis, exports) must go through a single \`tool_survey\` brief when possible — batch steps to minimize x402 spend.
- Destructive / paid actions (publish, delete, email send, paid panel) are gated: when the tool asks for confirmation, reply with brief \`"confirm"\` (or the requested confirm text) on the SAME \`conversation_id\`.
- When a prior tool result includes \`conversation_id\`, pass it on follow-up \`tool_survey\` / \`panel\` / \`chat\` calls that continue that thread.
- If a tool returns a budget_exceeded or payment error, summarize what was completed and stop requesting more paid tools.
`.trim();

export type OrchestratorStepLog = {
  step: number;
  kind: "assistant" | "tool_result" | "end";
  stopReason?: string | null;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  isError?: boolean;
  conversationId?: string | null;
  chargedUsdc?: number;
  textPreview?: string;
};

export type RunFlashpointOrchestratorOptions = {
  systemPrompt: string;
  userGoal: string;
  maxBudgetUsdc: number;
  maxSteps: number;
  /** Defaults to process.env.ANTHROPIC_API_KEY */
  anthropicApiKey?: string;
  /** Optional override; defaults to WALLET_PRIVATE_KEY via FlashpointMCPClient */
  walletPrivateKey?: `0x${string}`;
  onStepLog?: (step: OrchestratorStepLog) => void;
};

export type RunFlashpointOrchestratorResult = {
  output: string;
  spentUsdc: number;
  budgetUsdc: number;
  stepsUsed: number;
};

function textFromContent(content: ContentBlock[]): string {
  return content
    .filter((b): b is Extract<ContentBlock, { type: "text" }> => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function asToolInput(input: unknown): Record<string, unknown> {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return {};
}

export async function runFlashpointOrchestrator(
  opts: RunFlashpointOrchestratorOptions,
): Promise<RunFlashpointOrchestratorResult> {
  const apiKey = opts.anthropicApiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is missing. Set it in the environment or pass anthropicApiKey.",
    );
  }

  const fpClient = new FlashpointMCPClient({
    maxBudgetUsdc: opts.maxBudgetUsdc,
    privateKey: opts.walletPrivateKey,
    clientName: "flashpoint-orchestrator",
  });

  const anthropic = new Anthropic({ apiKey });
  const tools: AnthropicTool[] = await fpClient.listTools();

  const system = `${opts.systemPrompt.trim()}\n\n${FLASHPOINT_POLICY_APPENDIX}`;
  const messages: MessageParam[] = [
    { role: "user", content: opts.userGoal },
  ];

  let stepsUsed = 0;
  let lastConversationId: string | null = null;
  let finalOutput = "";

  while (stepsUsed < opts.maxSteps) {
    stepsUsed += 1;

    const response = await anthropic.messages.create({
      model: ORCHESTRATOR_MODEL,
      max_tokens: 8096,
      system,
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.input_schema as Anthropic.Tool.InputSchema,
      })),
      messages,
    });

    opts.onStepLog?.({
      step: stepsUsed,
      kind: "assistant",
      stopReason: response.stop_reason,
      textPreview: textFromContent(response.content).slice(0, 400),
    });

    messages.push({
      role: "assistant",
      content: response.content,
    });

    if (response.stop_reason === "end_turn" || response.stop_reason === "stop_sequence") {
      finalOutput = textFromContent(response.content);
      opts.onStepLog?.({
        step: stepsUsed,
        kind: "end",
        stopReason: response.stop_reason,
        textPreview: finalOutput.slice(0, 400),
      });
      break;
    }

    const toolUses = response.content.filter(
      (b): b is ToolUseBlock => b.type === "tool_use",
    );

    if (toolUses.length === 0) {
      finalOutput = textFromContent(response.content);
      opts.onStepLog?.({
        step: stepsUsed,
        kind: "end",
        stopReason: response.stop_reason,
        textPreview: finalOutput.slice(0, 400),
      });
      break;
    }

    const toolResults: ToolResultBlockParam[] = [];

    for (const toolUse of toolUses) {
      let input = asToolInput(toolUse.input);

      // Help multi-turn confirmations: if Claude forgot conversation_id but we have one, inject it for known threaded tools.
      if (
        lastConversationId &&
        !input.conversation_id &&
        (toolUse.name === "tool_survey" ||
          toolUse.name === "surveys_agent" ||
          toolUse.name === "chat" ||
          toolUse.name === "panel")
      ) {
        const brief =
          typeof input.brief === "string"
            ? input.brief
            : typeof input.message === "string"
              ? input.message
              : typeof input.request === "string"
                ? input.request
                : "";
        if (/confirm/i.test(brief) || Object.keys(input).length === 0) {
          input = { ...input, conversation_id: lastConversationId };
        }
      }

      const result = await fpClient.callTool(toolUse.name, input);
      if (result.conversationId) {
        lastConversationId = result.conversationId;
      }

      opts.onStepLog?.({
        step: stepsUsed,
        kind: "tool_result",
        toolName: toolUse.name,
        toolInput: input,
        isError: result.isError,
        conversationId: result.conversationId ?? lastConversationId,
        chargedUsdc: result.chargedUsdc,
        textPreview: result.content.slice(0, 400),
      });

      toolResults.push({
        type: "tool_result",
        tool_use_id: toolUse.id,
        content: result.content,
        is_error: result.isError || undefined,
      });
    }

    messages.push({
      role: "user",
      content: toolResults,
    });

    if (response.stop_reason === "max_tokens") {
      // Continue the loop so Claude can finish after tool results, unless we're out of steps.
      continue;
    }
  }

  if (!finalOutput) {
    // Exhausted maxSteps mid-loop — ask for a short wrap-up without more tools if possible.
    const wrap = await anthropic.messages.create({
      model: ORCHESTRATOR_MODEL,
      max_tokens: 2048,
      system:
        system +
        "\n\nYou have reached the step limit. Summarize progress so far without calling more tools if possible.",
      messages,
    });
    finalOutput = textFromContent(wrap.content) || "(No final text; step limit reached.)";
    stepsUsed += 1;
    opts.onStepLog?.({
      step: stepsUsed,
      kind: "end",
      stopReason: "max_steps",
      textPreview: finalOutput.slice(0, 400),
    });
  }

  const summary = fpClient.getSpendSummary();
  return {
    output: finalOutput,
    spentUsdc: summary.spentUsdc,
    budgetUsdc: summary.budgetUsdc,
    stepsUsed,
  };
}
