import type { ResearchJob } from "@prisma/client";
import { z } from "zod";
import { FLASHPOINT_SURVEY_BUDGET_USDC, type ResearchHistory, type ResearchJobView } from "@/lib/researchTypes";
import { log } from "@/lib/log";
import { getLatestSnapshotPair, parseFrequencies } from "../analytics";
import { getActiveCampaign } from "../campaigns";
import { prisma } from "../db";
import { loadDocumentExcerpts } from "../documents";
import { FlashpointRestAccessError, isPublishedSurvey } from "../flashpoint/surveyData";
import { flashpointResearchMode } from "../researchPolicy";
import type { ShopProfile } from "../shops";
import {
  MAX_WASTE_ROWS,
  planResearch,
  publicPlan,
  researchResultSchema,
  runLocalResearch,
  storedPlanSchema,
  WASTE_LOOKBACK_DAYS,
} from "./plan";

import {
  FLASHPOINT_RUN_LIMIT_MS,
  FLASHPOINT_SURVEY_CALL_USDC,
  REST_ACCESS_MESSAGE,
  flashpointStateSchema,
  initialFlashpointState,
  publishResearchSurvey,
  researchRemainingUsdc,
  syncResearchSurvey,
  syncResearchSurveyViaWallet,
  type FlashpointProgress,
} from "./flashpoint";

const HISTORY_PAGE_SIZE = 10;

export class ResearchUnavailableError extends Error {}

export const createResearchSchema = z.object({
  prompt: z.string().trim().min(5, "Enter a shop question.").max(1200, "Keep your question to 1,200 characters."),
  maxBudgetUsdc: z.union([z.literal(0), z.literal(FLASHPOINT_SURVEY_BUDGET_USDC)], {
    errorMap: () => ({ message: "Choose the local or Flashpoint survey quote." }),
  }).default(0),
}).strict();

function readJson<S extends z.ZodTypeAny>(raw: string | null, schema: S): z.output<S> | null {
  if (raw === null) return null;
  try {
    const decoded = schema.safeParse(JSON.parse(raw));
    return decoded.success ? decoded.data : null;
  } catch {
    return null;
  }
}

function jobView(job: ResearchJob): ResearchJobView {
  const plan = readJson(job.planJson, storedPlanSchema);
  const flashpoint = readJson(job.flashpointJson, flashpointStateSchema);
  const interrupted = Boolean(flashpoint && job.status === "RUNNING" && isPastRunLimit(job));
  const status = !interrupted && (job.status === "AWAITING_APPROVAL" || job.status === "RUNNING" || job.status === "DONE")
    ? job.status : "FAILED";
  const eligibleWalletAction = Boolean(flashpoint?.mode === "live" && flashpointResearchMode() === "live" && job.surveyId &&
    !flashpoint.spendingUnconfirmed && researchRemainingUsdc(job.spentUsdc) >= FLASHPOINT_SURVEY_CALL_USDC);
  return {
    id: job.id,
    prompt: job.prompt,
    status,
    maxBudgetUsdc: job.maxBudgetUsdc,
    spentUsdc: job.spentUsdc,
    createdAt: job.createdAt.toISOString(),
    approvedAt: job.approvedAt?.toISOString() ?? null,
    finishedAt: job.finishedAt?.toISOString() ?? null,
    plan: plan && publicPlan(plan),
    result: readJson(job.resultJson, researchResultSchema),
    flashpoint: flashpoint && {
      mode: flashpoint.mode,
      surveyUrl: status === "DONE" ? flashpoint.surveyUrl : null,
      canSync: Boolean(job.surveyId && (status === "DONE" || status === "FAILED")),
      canResume: eligibleWalletAction && status === "FAILED" && Boolean(flashpoint.conversationId),
      canWalletSync: eligibleWalletAction && status === "DONE" &&
        (flashpoint.restDenied || !process.env.FLASHPOINT_SURVEYS_BEARER_TOKEN),
      remainingUsdc: researchRemainingUsdc(job.spentUsdc),
      confirmedResponses: flashpoint.responses,
      syncedAt: flashpoint.syncedAt,
      frequencies: flashpoint.frequencies,
      message: interrupted ? "The run was interrupted. Check Flashpoint before creating another survey." : flashpoint.message,
      spendingUnconfirmed: flashpoint.spendingUnconfirmed,
    },
  };
}

function isPastRunLimit(job: Pick<ResearchJob, "approvedAt">) {
  return Boolean(job.approvedAt && Date.now() - job.approvedAt.getTime() > FLASHPOINT_RUN_LIMIT_MS);
}

export async function createResearchJob(shop: ShopProfile, input: z.infer<typeof createResearchSchema>) {
  const mode = input.maxBudgetUsdc > 0 ? flashpointResearchMode() : null;
  if (input.maxBudgetUsdc > 0 && !mode) {
    throw new ResearchUnavailableError("Configure the Flashpoint wallet to publish a survey.");
  }
  const now = new Date();
  const cutoff = new Date(now.getTime() - WASTE_LOOKBACK_DAYS * 86_400_000);
  const [wasteRows, documents, campaign] = await Promise.all([
    prisma.wasteLog.findMany({
      where: { shopId: shop.id, timeNoted: { gte: cutoff, lte: now } },
      orderBy: [{ timeNoted: "desc" }, { id: "desc" }],
      take: MAX_WASTE_ROWS + 1,
      select: { itemName: true, status: true, quantity: true, timeNoted: true },
    }),
    loadDocumentExcerpts(shop.id),
    getActiveCampaign(shop.id),
  ]);
  const surveyId = campaign?.surveyId ?? null;
  const snapshotPair = surveyId && await getLatestSnapshotPair(
    shop.id, surveyId, shop.syntheticSurveyId === surveyId ? shop.syntheticPanelId : null,
  );
  const qr = snapshotPair ? snapshotPair.qr : null;
  const synthetic = snapshotPair ? snapshotPair.synthetic : null;
  const plan = planResearch({
    prompt: input.prompt,
    shop,
    now,
    wasteRows,
    documents,
    qr: qr && { frequencies: parseFrequencies(qr.rawJson), syncedAt: qr.syncedAt },
    synthetic: synthetic && { frequencies: parseFrequencies(synthetic.rawJson), syncedAt: synthetic.syncedAt },
  });

  const job = await prisma.researchJob.create({
    data: {
      shopId: shop.id,
      prompt: input.prompt,
      surveyId: mode ? null : surveyId,
      status: "AWAITING_APPROVAL",
      planJson: JSON.stringify(mode ? {
        ...plan,
        steps: [
          ...plan.steps,
          "Build and verify a public Flashpoint survey for first-party sharing.",
          "Sync the survey’s public-link responses into this research job.",
        ],
      } : plan),
      maxBudgetUsdc: input.maxBudgetUsdc,
      flashpointJson: mode ? JSON.stringify(initialFlashpointState(mode)) : null,
    },
  });
  return jobView(job);
}

export async function listResearchJobs(shopId: string, cursor: string | null): Promise<ResearchHistory | null> {
  const anchor = cursor && await prisma.researchJob.findFirst({
    where: { shopId, id: cursor },
    select: { id: true, createdAt: true },
  });
  if (cursor && !anchor) return null;

  const rows = await prisma.researchJob.findMany({
    where: {
      shopId,
      ...(anchor ? { OR: [
        { createdAt: { lt: anchor.createdAt } },
        { createdAt: anchor.createdAt, id: { lt: anchor.id } },
      ] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: HISTORY_PAGE_SIZE + 1,
  });
  const jobs = rows.slice(0, HISTORY_PAGE_SIZE);
  return {
    jobs: jobs.map(jobView),
    nextCursor: rows.length > HISTORY_PAGE_SIZE ? jobs.at(-1)!.id : null,
  };
}

export async function approveResearchJob(shopId: string, id: string) {
  const job = await prisma.researchJob.findFirst({ where: { id, shopId } });
  if (!job) return null;
  if (job.status !== "AWAITING_APPROVAL") return jobView(job);
  if (job.maxBudgetUsdc > 0) return approveFlashpointJob(job);
  return prisma.$transaction(async (transaction) => {
    // Keep the local run in the same transaction. A process interruption rolls back the approval.
    const approved = await transaction.researchJob.updateMany({
      where: { id, shopId, status: "AWAITING_APPROVAL", maxBudgetUsdc: 0, spentUsdc: 0 },
      data: { status: "RUNNING", approvedAt: new Date() },
    });
    const job = await transaction.researchJob.findFirst({ where: { id, shopId } });
    if (!job || approved.count === 0) return job ? jobView(job) : null;

    const plan = readJson(job.planJson, storedPlanSchema);
    const result = plan ? runLocalResearch(plan) : null;
    const completed = await transaction.researchJob.update({
      where: { id, shopId },
      data: {
        status: result ? "DONE" : "FAILED",
        finishedAt: new Date(),
        resultSummary: result?.summary ?? "The approved plan could not be read.",
        resultJson: result ? JSON.stringify(result) : null,
        spentUsdc: 0,
      },
    });
    return jobView(completed);
  });
}

async function approveFlashpointJob(job: ResearchJob, resume = false) {
  const mode = flashpointResearchMode();
  const saved = readJson(job.flashpointJson, flashpointStateSchema);
  if (job.maxBudgetUsdc !== FLASHPOINT_SURVEY_BUDGET_USDC || !saved || !mode || saved.mode !== mode) {
    throw new ResearchUnavailableError("The Flashpoint configuration has changed. Preview a new quote before running.");
  }

  const claimed = await prisma.researchJob.updateMany({
    where: { id: job.id, shopId: job.shopId, status: job.status, spentUsdc: job.spentUsdc, approvedAt: job.approvedAt },
    data: { status: "RUNNING", approvedAt: new Date() },
  });
  if (claimed.count !== 1) {
    return jobView(await prisma.researchJob.findUniqueOrThrow({ where: { id: job.id, shopId: job.shopId } }));
  }

  let progress: FlashpointProgress = { surveyId: resume ? job.surveyId : null, spentUsdc: job.spentUsdc, state: saved };
  const plan = readJson(job.planJson, storedPlanSchema);
  const result = plan && runLocalResearch(plan);
  const where = { id: job.id, shopId: job.shopId };

  async function checkpoint(next: FlashpointProgress) {
    let verified = next;
    try {
      await prisma.$transaction(async (transaction) => {
        const candidate = next.surveyId;
        const campaign = candidate && await transaction.campaign.findFirst({
          where: { surveyId: candidate }, select: { id: true },
        });
        const priorJob = candidate && await transaction.researchJob.findFirst({
          where: { surveyId: candidate, id: { not: job.id }, maxBudgetUsdc: { gt: 0 } },
          select: { id: true },
        });
        if (campaign || priorJob) {
          verified = { ...next, surveyId: null, state: { ...next.state, surveyUrl: null } };
        }
        await transaction.researchJob.update({
          where: { ...where, status: "RUNNING" },
          data: {
            surveyId: verified.surveyId,
            spentUsdc: verified.spentUsdc,
            flashpointJson: JSON.stringify(verified.state),
          },
        });
      });
    } catch (error) {
      // Preserve observed charges without linking an unverified candidate after a failed write.
      progress = {
        ...progress,
        spentUsdc: next.spentUsdc,
        state: { ...progress.state, spendingUnconfirmed: next.state.spendingUnconfirmed },
      };
      throw error;
    }
    progress = verified;
    if (verified !== next) throw new Error("Flashpoint returned a survey already linked to ShelfPulse.");
  }

  let status: "DONE" | "FAILED" = "DONE";
  try {
    if (!plan || !result) throw new Error("The approved plan could not be read.");
    progress = await publishResearchSurvey({
      jobId: job.id,
      prompt: job.prompt,
      plan,
      surveyQuestions: result.surveyQuestions,
      mode,
      resume: resume ? progress : undefined,
      checkpoint,
    });
    try {
      if (progress.state.restDenied && !process.env.FLASHPOINT_SURVEYS_BEARER_TOKEN) {
        progress.state.message = REST_ACCESS_MESSAGE;
      } else {
        const state = await syncResearchSurvey(job.shopId, progress.surveyId!, progress.state);
        progress = { ...progress, state: { ...state, restDenied: false } };
      }
    } catch (error) {
      log.warn("research", "initial survey analytics unavailable", { jobId: job.id, error: String(error) });
      if (error instanceof FlashpointRestAccessError) {
        progress.state.restDenied = true;
        progress.state.message = REST_ACCESS_MESSAGE;
      } else {
        progress.state.message = "The survey is live. Try syncing responses again shortly.";
      }
    }
  } catch (error) {
    status = "FAILED";
    log.warn("research", "Flashpoint research did not complete", { jobId: job.id, error: String(error) });
    progress.state.message = progress.surveyId
      ? progress.state.restDenied
        ? "Flashpoint saved the survey, but its REST API denied the wallet. You can resume this survey or check its status."
        : "The survey is not confirmed live. Check its status before creating another survey."
      : "The survey could not be verified. Check Flashpoint before creating another survey.";
  }

  await prisma.researchJob.updateMany({
    where: { ...where, status: "RUNNING" },
    data: {
      status,
      surveyId: progress.surveyId,
      spentUsdc: progress.spentUsdc,
      finishedAt: new Date(),
      flashpointJson: JSON.stringify(progress.state),
      resultSummary: result?.summary,
      resultJson: result ? JSON.stringify(result) : null,
    },
  });
  return jobView(await prisma.researchJob.findUniqueOrThrow({ where }));
}

export async function refreshResearchJob(shopId: string, id: string) {
  const where = { id, shopId };
  const job = await prisma.researchJob.findFirst({ where });
  if (!job) return null;
  const state = readJson(job.flashpointJson, flashpointStateSchema);
  if (!state || !job.surveyId || !state.surveyUrl || job.status === "AWAITING_APPROVAL" ||
      (job.status === "RUNNING" && !isPastRunLimit(job))) {
    throw new ResearchUnavailableError("The survey is not ready to sync.");
  }
  try {
    if (job.status !== "DONE" && state.mode === "live" && !(await isPublishedSurvey(job.surveyId))) {
      throw new ResearchUnavailableError("Flashpoint reports that the survey is not active.");
    }
    const refreshed = await syncResearchSurvey(shopId, job.surveyId, state);
    return jobView(await prisma.researchJob.update({
      where: { ...where, status: job.status, spentUsdc: job.spentUsdc },
      data: {
        status: "DONE",
        finishedAt: job.finishedAt ?? new Date(),
        flashpointJson: JSON.stringify({ ...refreshed, restDenied: false }),
      },
    }));
  } catch (error) {
    if (!(error instanceof FlashpointRestAccessError)) throw error;
    await prisma.researchJob.updateMany({
      where: { ...where, status: job.status, spentUsdc: job.spentUsdc },
      data: { flashpointJson: JSON.stringify({ ...state, restDenied: true, message: REST_ACCESS_MESSAGE }) },
    });
    throw new ResearchUnavailableError(REST_ACCESS_MESSAGE);
  }
}

export async function recoverResearchJob(
  shopId: string,
  id: string,
  action: "resume" | "wallet_sync",
  expectedSpentUsdc: number,
) {
  const where = { id, shopId };
  const job = await prisma.researchJob.findFirst({ where });
  if (!job) return null;
  const state = readJson(job.flashpointJson, flashpointStateSchema);
  const pendingOrDone = job.status === "FAILED" || job.status === "DONE" || (job.status === "RUNNING" && isPastRunLimit(job));
  if (state?.mode !== "live" || flashpointResearchMode() !== "live" ||
      !job.surveyId || !pendingOrDone || state.spendingUnconfirmed ||
      job.spentUsdc !== expectedSpentUsdc || researchRemainingUsdc(job.spentUsdc) < FLASHPOINT_SURVEY_CALL_USDC) {
    throw new ResearchUnavailableError("This wallet action is unavailable. Refresh the job and check its remaining budget.");
  }

  if (action === "resume") {
    if (!state.conversationId || job.status === "DONE") {
      throw new ResearchUnavailableError("There is no unfinished Flashpoint publish conversation to resume.");
    }
    return approveFlashpointJob(job, true);
  }

  if (job.status !== "DONE") {
    throw new ResearchUnavailableError("Publish the survey before approving a wallet sync.");
  }

  const claimed = await prisma.researchJob.updateMany({
    where: { ...where, status: job.status, spentUsdc: expectedSpentUsdc, approvedAt: job.approvedAt },
    data: {
      status: "RUNNING",
      approvedAt: new Date(),
      flashpointJson: JSON.stringify({ ...state, spendingUnconfirmed: true, message: "Reading survey results via Flashpoint MCP." }),
    },
  });
  if (!claimed.count) return jobView(await prisma.researchJob.findUniqueOrThrow({ where }));

  let updated = state;
  let spent = job.spentUsdc;
  let status = job.status === "DONE" ? "DONE" : "FAILED";
  try {
    const result = await syncResearchSurveyViaWallet(job.surveyId);
    spent = Number((spent + result.chargedUsdc).toFixed(6));
    updated = {
      ...state,
      spendingUnconfirmed: result.spendingUnconfirmed,
      message: result.data ? null : "Flashpoint did not return verified public-link results.",
    };
    if (result.data) {
      updated = {
        ...updated,
        responses: result.data.complete,
        frequencies: result.data.frequencies,
        syncedAt: new Date().toISOString(),
      };
      status = "DONE";
    }
  } catch (error) {
    log.warn("research", "wallet result sync did not complete", { jobId: id, error: String(error) });
    updated = { ...state, spendingUnconfirmed: true, message: "Flashpoint wallet sync did not complete." };
  }

  return jobView(await prisma.researchJob.update({
    where: { ...where, status: "RUNNING" },
    data: {
      status,
      spentUsdc: spent,
      finishedAt: new Date(),
      flashpointJson: JSON.stringify(updated),
    },
  }));
}
