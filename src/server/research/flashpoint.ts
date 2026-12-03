import { z } from "zod";
import { FLASHPOINT_SURVEY_BUDGET_USDC, type FlashpointResearchMode } from "@/lib/researchTypes";
import { extractFlashpointAgentJson } from "@/lib/flashpointAgentText";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { log } from "@/lib/log";
import { upsertAnalyticsSnapshot } from "../analytics";
import { finishPublishSystemPrompt } from "../copilot/prompts";
import { runResearch } from "../flashpoint/runResearch";
import { parseOrchestratorArtifacts } from "../flashpoint/parse";
import { orchestratorPublishComplete } from "../flashpoint/publishEvidence";
import { OPEN_PANEL } from "../flashpoint/surveyData";
import type { StoredPlan } from "./plan";
import {
  openResearchFinishUserGoal,
  openResearchSystemPrompt,
  openResearchToolBrief,
  openResearchUserGoal,
} from "./prompts";

export const FLASHPOINT_SURVEY_CALL_USDC = 0.50;
export const REST_ACCESS_MESSAGE =
  "Flashpoint’s survey REST API denied wallet access. Use Insights → Sync all responses when budget remains.";
const TOOL_TIMEOUT_MS = 610_000;
export const FLASHPOINT_RUN_LIMIT_MS = 2_000_000;

const frequency = z.object({
  question: z.string(),
  total: z.number().int().nonnegative().nullable(),
  answers: z.array(z.object({ label: z.string(), count: z.number().int().nonnegative() })),
});

export const flashpointStateSchema = z.object({
  mode: z.enum(["live", "mock"]),
  conversationId: z.string().nullable().default(null),
  surveyUrl: z.string().url().nullable().default(null),
  message: z.string().nullable().default(null),
  restDenied: z.boolean().default(false),
  spendingUnconfirmed: z.boolean().default(false),
  responses: z.number().int().nonnegative().nullable().default(null),
  syncedAt: z.string().nullable().default(null),
  frequencies: z.array(frequency).default([]),
});
export type FlashpointState = z.infer<typeof flashpointStateSchema>;

export function initialFlashpointState(mode: FlashpointResearchMode): FlashpointState {
  return flashpointStateSchema.parse({ mode });
}

function surveyUrl(content: string, surveyId: string, previous?: string | null) {
  for (const match of content.matchAll(/https:\/\/[^\s"'<>\\)]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[.,;\\`*]+$/, ""));
      const trusted = ["flashpoint.ai", "flashpointopinions.com"].some(
        (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`),
      );
      if (trusted && !url.username && !url.password && url.pathname.split("/").includes(surveyId) &&
          !url.pathname.startsWith("/api/")) return url.href;
    } catch {
      // Ignore malformed links and fall back to the documented public survey path.
    }
  }
  const fromArtifacts = parseOrchestratorArtifacts(content).publicLinkUrl;
  if (fromArtifacts) {
    try {
      const url = new URL(fromArtifacts.replace(/[.,;\\`*]+$/, ""));
      if (url.pathname.split("/").includes(surveyId)) return url.href;
    } catch {
      /* fall through */
    }
  }
  return previous ?? `https://flashpoint.ai/s/${encodeURIComponent(surveyId)}`;
}

export type FlashpointProgress = {
  surveyId: string | null;
  spentUsdc: number;
  state: FlashpointState;
};

/**
 * Publish (or resume publish) via the same Claude orchestrator path as pulse:
 * forced first tool_survey brief, auto-confirm drain, optional Claude follow-ups within budget.
 */
export async function publishResearchSurvey(input: {
  jobId: string;
  prompt: string;
  plan: StoredPlan;
  surveyQuestions: string[];
  mode: FlashpointResearchMode;
  priorSpentUsdc?: number;
  resume?: FlashpointProgress;
  checkpoint: (progress: FlashpointProgress) => Promise<void>;
}) {
  const priorSpent = input.priorSpentUsdc ?? input.resume?.spentUsdc ?? 0;
  const budgetUsdc = researchRemainingUsdc(priorSpent);
  if (budgetUsdc < FLASHPOINT_SURVEY_CALL_USDC && input.mode === "live") {
    throw new Error("Not enough remaining USDC budget to continue this Flashpoint survey.");
  }

  await input.checkpoint({
    surveyId: input.resume?.surveyId ?? null,
    spentUsdc: priorSpent,
    state: {
      ...(input.resume?.state ?? initialFlashpointState(input.mode)),
      spendingUnconfirmed: true,
      message: "Waiting for Flashpoint.",
    },
  });

  const resumeTarget = input.resume?.surveyId && input.resume.state.conversationId
    ? {
        surveyId: input.resume.surveyId,
        conversationId: input.resume.state.conversationId,
        publicLinkUrl: input.resume.state.surveyUrl ?? surveyUrl("", input.resume.surveyId),
      }
    : null;

  const result = resumeTarget
    ? await runResearch({
        action: "finish_publish",
        flashpointTarget: resumeTarget,
        systemPrompt: finishPublishSystemPrompt(),
        userGoal: openResearchFinishUserGoal(resumeTarget),
        maxBudgetUsdc: budgetUsdc,
        maxSteps: 10,
        maxConfirms: 3,
      })
    : await runResearch({
        action: "open_research",
        systemPrompt: openResearchSystemPrompt(),
        userGoal: openResearchUserGoal({
          prompt: input.prompt,
          plan: input.plan,
          surveyQuestions: input.surveyQuestions,
        }),
        toolBrief: openResearchToolBrief({
          prompt: input.prompt,
          plan: input.plan,
          surveyQuestions: input.surveyQuestions,
        }),
        maxBudgetUsdc: budgetUsdc,
        maxSteps: 14,
        maxConfirms: 3,
      });

  const surveyOutput = result.toolOutputs?.find(({ name }) => name === "tool_survey");
  const combined = [surveyOutput?.content, result.output].filter(Boolean).join("\n\n");
  const artifacts = parseOrchestratorArtifacts(combined || result.output);
  const surveyId = input.resume?.surveyId ?? artifacts.surveyId;
  const conversationId =
    surveyOutput?.conversationId ?? artifacts.conversationId ?? input.resume?.state.conversationId ?? null;
  const publicLinkUrl = surveyId
    ? surveyUrl(combined || result.output, surveyId, input.resume?.state.surveyUrl ?? artifacts.publicLinkUrl)
    : null;

  const spentUsdc = Number((priorSpent + result.spentUsdc).toFixed(6));
  let progress: FlashpointProgress = {
    surveyId,
    spentUsdc,
    state: {
      ...(input.resume?.state ?? initialFlashpointState(input.mode)),
      conversationId,
      surveyUrl: publicLinkUrl,
      spendingUnconfirmed: false,
      message: null,
    },
  };
  await input.checkpoint(progress);

  if (!surveyId || !publicLinkUrl) {
    throw new Error("Flashpoint finished without survey_id or public URL.");
  }

  const live = await orchestratorPublishComplete(surveyId, result);
  if (!live) {
    log.warn("research", "orchestrator did not confirm LIVE", {
      jobId: input.jobId,
      surveyId,
      outputPreview: log.preview(result.output, 400),
    });
    throw new Error("Flashpoint did not confirm that the survey is live.");
  }

  progress = {
    ...progress,
    state: { ...progress.state, surveyUrl: publicLinkUrl, conversationId, message: null },
  };
  await input.checkpoint(progress);
  return progress;
}

export function researchRemainingUsdc(spent: number) {
  return Math.max(0, Number((FLASHPOINT_SURVEY_BUDGET_USDC - spent).toFixed(6)));
}

function surveyReplyText(content: string) {
  try {
    const parsed: unknown = JSON.parse(content);
    if (Array.isArray(parsed)) return parsed.map((part) => typeof part === "string" ? part : JSON.stringify(part)).join("\n");
  } catch {
    // Tool text replies may be plaintext.
  }
  return content;
}

const walletAnalytics = z.object({
  survey_id: z.string(),
  panel_id: z.literal("open"),
  status: z.enum(["active", "published"]),
  complete: z.number().int().nonnegative(),
  frequencies: z.array(frequency).max(5),
});

export function parseWalletSurveyAnalytics(content: string, surveyId: string) {
  const agentJson = extractFlashpointAgentJson(surveyReplyText(content));
  const parsed = walletAnalytics.safeParse(agentJson);
  if (!parsed.success || parsed.data.survey_id !== surveyId) return null;
  return {
    ...parsed.data,
    frequencies: parsed.data.frequencies
      .filter(({ question }) => !!question.trim())
      .slice(0, 5)
      .map((row) => ({
        question: row.question.slice(0, 240),
        total: row.total,
        answers: row.answers.slice(0, 12).map((answer) => ({
          label: answer.label.slice(0, 180),
          count: answer.count,
        })),
      })),
  };
}

export async function syncResearchSurveyViaWallet(surveyId: string) {
  const client = new FlashpointMCPClient({
    maxBudgetUsdc: FLASHPOINT_SURVEY_CALL_USDC,
    clientName: "tomorrows-tray-survey-sync",
    toolTimeoutMs: TOOL_TIMEOUT_MS,
  });
  const result = await client.callTool("tool_survey", {
    survey_id: surveyId,
    brief: [
      "Read only. Check the survey status and fetch analytics with panel_id=open for public-link completed responses.",
      "Exclude all synthetic and recruited panels. Do not edit, publish, send, or confirm any action.",
      'Return only JSON: {"survey_id":"<survey_id>","panel_id":"open","status":"active","complete":0,"frequencies":[{"question":"<text>","total":0,"answers":[{"label":"<answer>","count":0}]}]}.',
      "Use the actual status. If open-only results cannot be verified, return an error. Include at most 5 questions.",
    ].join(" "),
  });
  const data = !result.isError ? parseWalletSurveyAnalytics(result.content, surveyId) : null;
  if (!data) {
    log.warn("research", "wallet analytics parse failed", {
      surveyId,
      preview: log.preview(result.content, 500),
    });
  }
  return {
    chargedUsdc: result.chargedUsdc,
    spendingUnconfirmed: Boolean(result.paymentUncertain),
    data,
  };
}

export async function syncResearchSurvey(
  shopId: string,
  surveyId: string,
  state: FlashpointState,
): Promise<{ state: FlashpointState; chargedUsdc: number }> {
  if (state.mode === "mock") {
    const frequencies = [{
      question: "Would you come back later for your first choice?",
      total: 4,
      answers: [{ label: "Yes", count: 3 }, { label: "No", count: 1 }],
    }];
    await upsertAnalyticsSnapshot({
      shopId,
      surveyId,
      panelId: OPEN_PANEL,
      sourceType: "QR_REAL",
      rawJson: JSON.stringify({
        total_responses: 4,
        frequencies: frequencies.map((f, i) => ({
          question_id: `Q${i + 1}`,
          text: f.question,
          total_responses: f.total,
          distribution: f.answers.map((a) => ({ value: a.label, count: a.count })),
        })),
      }),
    });
    return {
      chargedUsdc: 0,
      state: {
        ...state,
        responses: 4,
        syncedAt: new Date().toISOString(),
        frequencies,
        message: null,
        restDenied: false,
      },
    };
  }

  const synced = await syncResearchSurveyViaWallet(surveyId);
  if (!synced.data) {
    return {
      chargedUsdc: synced.chargedUsdc,
      state: {
        ...state,
        spendingUnconfirmed: state.spendingUnconfirmed || synced.spendingUnconfirmed,
        message: "Flashpoint did not return verified public-link results. Use Insights → Sync all responses.",
      },
    };
  }

  await upsertAnalyticsSnapshot({
    shopId,
    surveyId,
    panelId: OPEN_PANEL,
    sourceType: "QR_REAL",
    rawJson: JSON.stringify({
      total_responses: synced.data.complete,
      frequencies: synced.data.frequencies.map((f, i) => ({
        question_id: `Q${i + 1}`,
        text: f.question,
        total_responses: f.total,
        distribution: f.answers.map((a) => ({ value: a.label, count: a.count })),
      })),
    }),
  });

  return {
    chargedUsdc: synced.chargedUsdc,
    state: {
      ...state,
      responses: synced.data.complete,
      syncedAt: new Date().toISOString(),
      frequencies: synced.data.frequencies,
      message: null,
      restDenied: false,
      spendingUnconfirmed: synced.spendingUnconfirmed,
    },
  };
}
