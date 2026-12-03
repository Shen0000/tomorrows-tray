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
} from "./flashpointClient";
import { unwrapFlashpointAgentText } from "./flashpointAgentText";
import {
  FLASHPOINT_GENERIC_CONFIRM_BRIEF,
  FLASHPOINT_PUBLISH_CONFIRM_BRIEF,
} from "./flashpointConfirm";
import { log } from "./log";

export const ORCHESTRATOR_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5";

const FLASHPOINT_POLICY_APPENDIX = `
## Flashpoint MCP operating rules
- You have Flashpoint tools loaded dynamically from the MCP server. Prefer direct tools over \`chat\`.
- ALL survey work goes through \`tool_survey\` (never \`chat\`). The surveys agent chains internal tools itself — one brief can design + SurveyCheck + publish. Do NOT split that into multiple paid \`tool_survey\` calls.
- Say "just build it / skip the plan" so the agent does not open a plan-approval card (that wastes a confirm round).
- Destructive actions (publish, delete, email, paid sample) are gated: Flashpoint asks for confirmation, then ONE follow-up on the SAME \`conversation_id\` + \`survey_id\` executes it. That confirm must acknowledge publish_readiness warnings and call publish_survey; this orchestrator auto-sends it — do not redesign after a confirm card.
- Turn 1 briefs must run surveycheck + run_qa_round and list publish_readiness warnings. Stay on MCP tool_survey only (Wallet JWT is not a Surveys REST Auth0 token).
- Every \`tool_survey\` turn is x402-paywalled — including the confirmation turn. Never open a new conversation to resolve a pending approval.
- When a prior tool result includes \`conversation_id\`, pass it on follow-up threaded tools.
- If a tool returns a budget_exceeded or payment error, summarize what was completed and stop requesting more paid tools.
`.trim();

const CONFIRMABLE_TOOLS = new Set([
  "tool_survey",
  "surveys_agent",
  "panel",
  "chat",
]);

/** Detect Flashpoint confirm / approval gates in tool output. */
export function needsFlashpointConfirm(content: string): boolean {
  const text = unwrapFlashpointAgentText(content);
  if (!text) return false;
  // Already done — do not confirm again.
  if (
    /\b(published|is now (live|active)|status["']?\s*:\s*["']?active|publish(ed)? successfully)\b/i.test(
      text,
    ) &&
    !/\b(please confirm|awaiting (your )?confirm|confirmation (needed|required)|approval_needed|confirm to (proceed|publish)|awaiting_publish_confirmation)\b/i.test(
      text,
    )
  ) {
    return false;
  }
  if (
    /\b(approval_needed|please confirm|confirm to (proceed|publish|continue)|awaiting (your )?confirm|reply (with )?["']?confirm|type ["']?confirm|confirmation (needed|required|gated)|ready to publish.*confirm)\b/i.test(
      text,
    ) || (/\bconfirm\b/i.test(text) && /\b(publish|destructive|proceed)\b/i.test(text))
  ) {
    return true;
  }
  // Nested MCP replies often omit "please confirm" but leave draft / awaiting publish.
  return (
    /["'](?:survey_status|publication_status|status)["']\s*:\s*["'](?:draft|awaiting_publish_confirmation)["']/i.test(
      text,
    ) ||
    /\bawaiting_publish_confirmation\b/i.test(text) ||
    (/\bstill (?:a )?draft\b/i.test(text) && /\b(?:publish|survey_id|public)\b/i.test(text))
  );
}

/** Email / invitation send gates must never be auto-confirmed unless the caller opts in. */
export function looksLikeEmailSendGate(content: string): boolean {
  const text = unwrapFlashpointAgentText(content);
  if (!text) return false;
  return (
    /\b(?:send_email_list|send_survey_to_panel|resend_email_list|email_weekly_cap)\b/i.test(text) ||
    (/\b(?:send(?:ing)?|email(?:ing)?|invite|invitation)\b/i.test(text) &&
      /\b(?:email(?:\s+list)?|recipients?|mailing|inbox|invitation|invite)\b/i.test(text) &&
      /\b(?:confirm|approval|approve|proceed)\b/i.test(text))
  );
}

function extractSurveyIdFromText(text: string): string | null {
  const m =
    text.match(/"survey_id"\s*:\s*"([^"]+)"/i) ||
    text.match(/survey_id["\s:=]+([a-zA-Z0-9_-]{8,})/i);
  return m?.[1] ?? null;
}

/**
 * Docs: build+check+publish is one brief; publish still needs an explicit
 * confirm on the same conversation_id. Auto-drain those gates so Claude does
 * not spend extra turns (and USDC) redesigning.
 */
async function drainConfirmGates(opts: {
  fpClient: FlashpointMCPClient;
  toolName: string;
  content: string;
  conversationId: string | null;
  surveyId?: string | null;
  onStepLog?: RunFlashpointOrchestratorOptions["onStepLog"];
  step: number;
  maxConfirms?: number;
  allowEmailSendConfirm?: boolean;
}): Promise<{ content: string; conversationId: string | null; chargedUsdc: number }> {
  if (!CONFIRMABLE_TOOLS.has(opts.toolName) || !opts.conversationId) {
    return { content: opts.content, conversationId: opts.conversationId, chargedUsdc: 0 };
  }

  let content = opts.content;
  let latest = opts.content;
  let conversationId: string | null = opts.conversationId;
  let chargedUsdc = 0;
  let surveyId = opts.surveyId ?? extractSurveyIdFromText(content);
  const maxConfirms = opts.maxConfirms ?? 3;

  for (let i = 0; i < maxConfirms; i++) {
    if (!needsFlashpointConfirm(latest)) {
      log.info("orch", "auto-confirm: no gate detected", {
        tool: opts.toolName,
        attempt: i,
      });
      break;
    }

    if (!opts.allowEmailSendConfirm && looksLikeEmailSendGate(latest)) {
      log.info("orch", "auto-confirm: skipping email/send gate (owner approval required)", {
        tool: opts.toolName,
        attempt: i,
        preview: log.preview(latest, 240),
      });
      break;
    }

    log.info("orch", "auto-confirm: gate detected — sending confirm", {
      tool: opts.toolName,
      attempt: i + 1,
      maxConfirms,
      conversationId,
      surveyId,
      latestPreview: log.preview(latest, 240),
    });

    // Docs: omit conversation_id on create only; confirm turns must reuse it + survey_id.
    // A missing conversation_id would mint a new session and never resolve the gate.
    const emailGate = looksLikeEmailSendGate(latest);
    const confirmInput: Record<string, unknown> = {
      brief: emailGate ? FLASHPOINT_GENERIC_CONFIRM_BRIEF : FLASHPOINT_PUBLISH_CONFIRM_BRIEF,
      conversation_id: conversationId,
    };
    if (surveyId) confirmInput.survey_id = surveyId;

    // panel recruit uses `request` in some shapes; brief is correct for tool_survey.
    if (opts.toolName === "panel") {
      confirmInput.action = "recruit";
      confirmInput.request = FLASHPOINT_GENERIC_CONFIRM_BRIEF;
      confirmInput.brief = FLASHPOINT_GENERIC_CONFIRM_BRIEF;
    }
    const confirmResult = await opts.fpClient.callTool(opts.toolName, confirmInput);
    chargedUsdc += confirmResult.chargedUsdc;
    if (confirmResult.conversationId) {
      conversationId = confirmResult.conversationId;
    }
    const nextSurvey = extractSurveyIdFromText(confirmResult.content);
    if (nextSurvey) surveyId = nextSurvey;

    opts.onStepLog?.({
      step: opts.step,
      kind: "tool_result",
      toolName: opts.toolName,
      toolInput: confirmInput,
      isError: confirmResult.isError,
      conversationId,
      chargedUsdc: confirmResult.chargedUsdc,
      textPreview: `[auto-confirm ${i + 1}] ${confirmResult.content.slice(0, 360)}`,
    });

    latest = confirmResult.content;
    content = `${content}\n\n--- auto-confirm ${i + 1} ---\n${confirmResult.content}`;

    log.info("orch", "auto-confirm: result", {
      attempt: i + 1,
      isError: confirmResult.isError,
      chargedUsdc: confirmResult.chargedUsdc,
      conversationId,
      preview: log.preview(confirmResult.content, 300),
    });

    if (confirmResult.isError) break;
  }

  return { content, conversationId, chargedUsdc };
}

function defaultStepLog(step: OrchestratorStepLog): void {
  if (step.kind === "assistant") {
    log.info("orch", `step ${step.step} assistant`, {
      stopReason: step.stopReason,
      preview: step.textPreview,
    });
    return;
  }
  if (step.kind === "tool_result") {
    log.info("orch", `step ${step.step} tool_result`, {
      tool: step.toolName,
      isError: step.isError,
      chargedUsdc: step.chargedUsdc,
      conversationId: step.conversationId,
      input: step.toolInput
        ? log.preview(step.toolInput, 400)
        : undefined,
      preview: step.textPreview,
    });
    return;
  }
  log.info("orch", `step ${step.step} end`, {
    stopReason: step.stopReason,
    preview: step.textPreview,
  });
}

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

type ToolOutput = {
  name: string;
  content: string;
  conversationId: string | null;
};

export type ScopedTools = {
  names: string[];
  /**
   * Return a forced tool input, or `"claude"` to accept the model’s args (follow-up calls),
   * or `null` to reject the call.
   */
  inputFor: (
    name: string,
    completed: readonly ToolOutput[],
  ) => Record<string, unknown> | "claude" | null;
};

export type RunFlashpointOrchestratorOptions = {
  systemPrompt: string;
  userGoal: string;
  maxBudgetUsdc: number;
  maxSteps: number;
  /** Auto-confirm rounds after each tool_survey gate. Default 3. */
  maxConfirms?: number;
  /** Defaults to process.env.ANTHROPIC_API_KEY */
  anthropicApiKey?: string;
  /** Optional override; defaults to WALLET_PRIVATE_KEY via FlashpointMCPClient */
  walletPrivateKey?: `0x${string}`;
  onStepLog?: (step: OrchestratorStepLog) => void;
  scopedTools?: ScopedTools;
  /** When true, auto-confirm may proceed through email/invitation send gates. Default false. */
  allowEmailSendConfirm?: boolean;
};

export type RunFlashpointOrchestratorResult = {
  output: string;
  spentUsdc: number;
  budgetUsdc: number;
  stepsUsed: number;
  toolOutputs?: ToolOutput[];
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

  const onStepLog = (step: OrchestratorStepLog) => {
    defaultStepLog(step);
    opts.onStepLog?.(step);
  };

  log.info("orch", "start", {
    model: ORCHESTRATOR_MODEL,
    maxBudgetUsdc: opts.maxBudgetUsdc,
    maxSteps: opts.maxSteps,
    goalPreview: log.preview(opts.userGoal, 280),
  });

  const fpClient = new FlashpointMCPClient({
    maxBudgetUsdc: opts.maxBudgetUsdc,
    privateKey: opts.walletPrivateKey,
    clientName: "flashpoint-orchestrator",
  });

  const anthropic = new Anthropic({ apiKey });
  const tools: AnthropicTool[] = (await fpClient.listTools())
    .filter(({ name }) => !opts.scopedTools || opts.scopedTools.names.includes(name));
  log.info("orch", "tools listed", {
    count: tools.length,
    names: tools.map((t) => t.name),
    wallet: fpClient.address,
  });

  const system = `${opts.systemPrompt.trim()}\n\n${FLASHPOINT_POLICY_APPENDIX}`;
  const messages: MessageParam[] = [
    { role: "user", content: opts.userGoal },
  ];

  let stepsUsed = 0;
  let lastConversationId: string | null = null;
  let finalOutput = "";
  const toolOutputs: ToolOutput[] = [];
  const scopedCalls = new Set<string>();

  while (stepsUsed < opts.maxSteps) {
    stepsUsed += 1;
    log.info("orch", `claude turn ${stepsUsed}/${opts.maxSteps}`, {
      spentUsdc: fpClient.getSpendSummary().spentUsdc,
      remainingUsdc: fpClient.getSpendSummary().remainingUsdc,
      conversationId: lastConversationId,
    });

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

    onStepLog({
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
      onStepLog({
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
      onStepLog({
        step: stepsUsed,
        kind: "end",
        stopReason: response.stop_reason,
        textPreview: finalOutput.slice(0, 400),
      });
      break;
    }

    log.info("orch", `claude requested ${toolUses.length} tool call(s)`, {
      tools: toolUses.map((t) => t.name),
    });

    const toolResults: ToolResultBlockParam[] = [];

    for (const toolUse of toolUses) {
      let input = asToolInput(toolUse.input);
      if (opts.scopedTools) {
        if (!opts.scopedTools.names.includes(toolUse.name)) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: "This call is outside the current research action.",
            is_error: true,
          });
          continue;
        }
        const scopedInput = opts.scopedTools.inputFor(toolUse.name, toolOutputs);
        if (scopedInput === null) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: "This call is outside the current research action.",
            is_error: true,
          });
          continue;
        }
        if (scopedInput !== "claude") {
          input = scopedInput;
        }
        scopedCalls.add(toolUse.name);
      }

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
          log.info("orch", "injecting conversation_id into confirm call", {
            tool: toolUse.name,
            conversationId: lastConversationId,
          });
          input = { ...input, conversation_id: lastConversationId };
        }
      }

      log.info("orch", "calling Flashpoint tool", {
        tool: toolUse.name,
        input: log.preview(input, 500),
      });

      const result = await fpClient.callTool(toolUse.name, input);
      if (result.conversationId) {
        lastConversationId = result.conversationId;
      }

      onStepLog({
        step: stepsUsed,
        kind: "tool_result",
        toolName: toolUse.name,
        toolInput: input,
        isError: result.isError,
        conversationId: result.conversationId ?? lastConversationId,
        chargedUsdc: result.chargedUsdc,
        textPreview: result.content.slice(0, 400),
      });

      // Efficient path per Flashpoint docs: one batched brief, then confirm(s)
      // on the same conversation_id — drain gates here instead of extra Claude turns.
      const drained: Awaited<ReturnType<typeof drainConfirmGates>> = result.isError ||
        Boolean(opts.scopedTools && toolUse.name !== "tool_survey")
        ? {
            content: result.content,
            conversationId: lastConversationId,
            chargedUsdc: 0,
          }
        : await drainConfirmGates({
            fpClient,
            toolName: toolUse.name,
            content: result.content,
            conversationId: opts.scopedTools ? result.conversationId ?? null : lastConversationId,
            surveyId:
              (typeof input.survey_id === "string" && input.survey_id) ||
              extractSurveyIdFromText(result.content),
            onStepLog,
            step: stepsUsed,
            maxConfirms: opts.maxConfirms,
            allowEmailSendConfirm: opts.allowEmailSendConfirm,
          });

      if (!result.isError && opts.scopedTools) {
        toolOutputs.push({
          name: toolUse.name,
          content: drained.content,
          conversationId: drained.conversationId,
        });
      }

      if (drained.conversationId) {
        lastConversationId = drained.conversationId;
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: toolUse.id,
        content: drained.content,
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
    onStepLog({
      step: stepsUsed,
      kind: "end",
      stopReason: "max_steps",
      textPreview: finalOutput.slice(0, 400),
    });
  }

  const summary = fpClient.getSpendSummary();
  log.info("orch", "done", {
    stepsUsed,
    spentUsdc: summary.spentUsdc,
    budgetUsdc: summary.budgetUsdc,
    remainingUsdc: summary.remainingUsdc,
    calls: summary.calls.map((c) => ({
      name: c.name,
      chargedUsdc: c.chargedUsdc,
      success: c.success,
    })),
    outputPreview: log.preview(finalOutput, 400),
  });
  return {
    output: finalOutput,
    spentUsdc: summary.spentUsdc,
    budgetUsdc: summary.budgetUsdc,
    stepsUsed,
    toolOutputs: opts.scopedTools ? toolOutputs : undefined,
  };
}
