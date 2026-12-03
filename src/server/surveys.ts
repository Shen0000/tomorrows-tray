import { FLASHPOINT_SURVEY_CALL_USDC, parseWalletSurveyAnalytics, syncResearchSurveyViaWallet } from "./research/flashpoint";
import { flashpointStateSchema } from "./research/flashpoint";
import { getLatestSnapshotPair, parseFrequencies, upsertAnalyticsSnapshot } from "./analytics";
import { OPEN_PANEL } from "./flashpoint/surveyData";
import { prisma } from "./db";
import { log } from "@/lib/log";
import { flashpointResearchMode } from "./researchPolicy";
import type { SurveyHistoryItem, SurveyHistoryPage, SurveySyncResult } from "@/lib/surveyTypes";

const PAGE_SIZE = 20;

function readFlashpointState(raw: string | null) {
  if (!raw) return null;
  try {
    const parsed = flashpointStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Resolve a shop-owned survey usable for email send or sync. */
export async function resolveShopSurvey(shopId: string, surveyId: string) {
  const campaign = await prisma.campaign.findFirst({
    where: { shopId, surveyId },
  });
  if (campaign?.publicLinkUrl) {
    return {
      source: "campaign" as const,
      id: campaign.id,
      surveyId: campaign.surveyId,
      publicLinkUrl: campaign.publicLinkUrl,
      status: campaign.status,
      campaign,
    };
  }

  const job = await prisma.researchJob.findFirst({
    where: { shopId, surveyId, maxBudgetUsdc: { gt: 0 } },
    orderBy: { createdAt: "desc" },
  });
  const state = job ? readFlashpointState(job.flashpointJson) : null;
  if (job && state?.surveyUrl) {
    return {
      source: "research" as const,
      id: job.id,
      surveyId: job.surveyId!,
      publicLinkUrl: state.surveyUrl,
      status: job.status,
      job,
      state,
    };
  }
  return null;
}

export async function listShopSurveys(shopId: string, cursor: string | null): Promise<SurveyHistoryPage | null> {
  const campaigns = await prisma.campaign.findMany({
    where: { shopId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const jobs = await prisma.researchJob.findMany({
    where: {
      shopId,
      maxBudgetUsdc: { gt: 0 },
      surveyId: { not: null },
      status: { in: ["DONE", "FAILED"] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

  const campaignSurveyIds = new Set(campaigns.map((c) => c.surveyId));
  const items: SurveyHistoryItem[] = [];

  for (const campaign of campaigns) {
    const pair = await getLatestSnapshotPair(shopId, campaign.surveyId, campaign.emailPanelId ?? campaign.emailListId);
    const qr = pair?.qr ? parseFrequencies(pair.qr.rawJson) : null;
    items.push({
      id: `campaign:${campaign.id}`,
      source: "campaign",
      surveyId: campaign.surveyId,
      title: campaign.status === "LIVE" ? "Pulse survey (live)" : `Pulse survey · ${campaign.status.toLowerCase()}`,
      status: campaign.status,
      publicLinkUrl: campaign.publicLinkUrl,
      confirmedResponses: qr?.totalResponses ?? null,
      syncedAt: pair?.qr?.syncedAt.toISOString() ?? null,
      frequencies: (qr?.questions ?? []).slice(0, 5).map((q) => ({
        question: (q.question ?? "Question").slice(0, 240),
        total: q.totalResponses ?? null,
        answers: q.buckets.slice(0, 12).map((b) => ({ label: b.label.slice(0, 180), count: b.count })),
      })),
      createdAt: campaign.createdAt.toISOString(),
    });
  }

  for (const job of jobs) {
    if (!job.surveyId || campaignSurveyIds.has(job.surveyId)) continue;
    const state = readFlashpointState(job.flashpointJson);
    if (!state?.surveyUrl) continue;
    items.push({
      id: `research:${job.id}`,
      source: "research",
      surveyId: job.surveyId,
      title: job.prompt.slice(0, 120),
      status: job.status,
      publicLinkUrl: state.surveyUrl,
      confirmedResponses: state.responses,
      syncedAt: state.syncedAt,
      frequencies: state.frequencies,
      createdAt: job.createdAt.toISOString(),
    });
  }

  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));

  let start = 0;
  if (cursor) {
    const idx = items.findIndex((item) => item.id === cursor);
    if (idx < 0) return null;
    start = idx + 1;
  }
  const page = items.slice(start, start + PAGE_SIZE);
  return {
    surveys: page,
    nextCursor: start + PAGE_SIZE < items.length ? page.at(-1)?.id ?? null : null,
  };
}

export async function syncAllShopSurveys(shopId: string): Promise<SurveySyncResult> {
  const mode = flashpointResearchMode();
  if (mode !== "live" && mode !== "mock") {
    return {
      ok: false,
      spentUsdc: 0,
      results: [],
      message: "Configure the Flashpoint wallet to sync survey responses.",
    };
  }

  const listed = await listShopSurveys(shopId, null);
  const surveys = listed?.surveys ?? [];
  if (!surveys.length) {
    return { ok: true, spentUsdc: 0, results: [], message: "No surveys to sync." };
  }

  let spentUsdc = 0;
  const results: SurveySyncResult["results"] = [];

  for (const survey of surveys) {
    if (mode === "mock") {
      const frequencies = [{
        question: "Would you come back later for your first choice?",
        total: 4,
        answers: [{ label: "Yes", count: 3 }, { label: "No", count: 1 }],
      }];
      await upsertAnalyticsSnapshot({
        shopId,
        surveyId: survey.surveyId,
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
      if (survey.source === "research") {
        const jobId = survey.id.replace(/^research:/, "");
        const job = await prisma.researchJob.findFirst({ where: { id: jobId, shopId } });
        const state = readFlashpointState(job?.flashpointJson ?? null);
        if (job && state) {
          await prisma.researchJob.update({
            where: { id: job.id },
            data: {
              flashpointJson: JSON.stringify({
                ...state,
                responses: 4,
                frequencies,
                syncedAt: new Date().toISOString(),
                message: null,
                restDenied: false,
              }),
            },
          });
        }
      }
      results.push({
        surveyId: survey.surveyId,
        source: survey.source,
        ok: true,
        responses: 4,
        chargedUsdc: 0,
      });
      continue;
    }

    try {
      const synced = await syncResearchSurveyViaWallet(survey.surveyId);
      spentUsdc = Number((spentUsdc + synced.chargedUsdc).toFixed(6));
      if (!synced.data) {
        results.push({
          surveyId: survey.surveyId,
          source: survey.source,
          ok: false,
          responses: null,
          chargedUsdc: synced.chargedUsdc,
          error: "Flashpoint did not return verified public-link results.",
        });
        continue;
      }

      await upsertAnalyticsSnapshot({
        shopId,
        surveyId: survey.surveyId,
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

      if (survey.source === "research") {
        const jobId = survey.id.replace(/^research:/, "");
        const job = await prisma.researchJob.findFirst({ where: { id: jobId, shopId } });
        const state = readFlashpointState(job?.flashpointJson ?? null);
        if (job && state) {
          await prisma.researchJob.update({
            where: { id: job.id },
            data: {
              flashpointJson: JSON.stringify({
                ...state,
                responses: synced.data.complete,
                frequencies: synced.data.frequencies,
                syncedAt: new Date().toISOString(),
                message: null,
                restDenied: false,
              }),
            },
          });
        }
      }

      results.push({
        surveyId: survey.surveyId,
        source: survey.source,
        ok: true,
        responses: synced.data.complete,
        chargedUsdc: synced.chargedUsdc,
      });
    } catch (error) {
      log.warn("surveys", "sync failed", { surveyId: survey.surveyId, error: String(error) });
      results.push({
        surveyId: survey.surveyId,
        source: survey.source,
        ok: false,
        responses: null,
        chargedUsdc: 0,
        error: error instanceof Error ? error.message : "Sync failed",
      });
    }
  }

  const okCount = results.filter((r) => r.ok).length;
  return {
    ok: okCount > 0,
    spentUsdc,
    results,
    message: `Synced ${okCount}/${results.length} survey(s)${spentUsdc ? ` · ${spentUsdc.toFixed(2)} USDC` : ""}.`,
  };
}

export { FLASHPOINT_SURVEY_CALL_USDC, parseWalletSurveyAnalytics };
