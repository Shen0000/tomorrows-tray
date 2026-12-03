import { log } from "@/lib/log";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { prisma } from "./db";
import { getDemoShop } from "./shops";
import { getActiveCampaign } from "./campaigns";
import {
  extractJsonObject,
  extractResponseIds,
  normalizeAnalyticsPayload,
  syncResponseIdsForCampaign,
  upsertAnalyticsSnapshot,
} from "./analytics";
import { runResearch } from "./flashpoint/runResearch";

/**
 * Refresh analytics snapshots + pending redemptions.
 * Prefer Flashpoint REST analytics (deterministic). Fall back to tool_survey
 * narration only if REST is unavailable.
 */
export async function syncAnalytics(): Promise<{
  ok: boolean;
  surveyId: string | null;
  upsertedResponses: number;
  message: string;
  spentUsdc: number;
  source?: "rest" | "orchestrator" | "none";
}> {
  const shop = await getDemoShop();
  const campaign =
    (await getActiveCampaign(shop.id)) ??
    (await prisma.campaign.findFirst({
      where: { shopId: shop.id, surveyId: shop.activeSurveyId ?? undefined },
      orderBy: { createdAt: "desc" },
    }));
  const surveyId = shop.activeSurveyId ?? campaign?.surveyId ?? null;

  log.info("sync", "analytics sync start", {
    shopId: shop.id,
    surveyId,
    campaignId: campaign?.id ?? null,
    campaignStatus: campaign?.status ?? null,
  });

  if (!surveyId) {
    log.warn("sync", "no active survey to sync");
    return {
      ok: false,
      surveyId: null,
      upsertedResponses: 0,
      message: "No active survey to sync",
      spentUsdc: 0,
      source: "none",
    };
  }

  let spentUsdc = 0;
  let message = "";
  let rawPayload: unknown = null;
  let source: "rest" | "orchestrator" | "none" = "none";

  // 1) Prefer REST: frequencies + response list (same wallet JWT, no x402 on GET)
  if (process.env.MOCK_FLASHPOINT !== "1") {
    try {
      const rest = await fetchSurveyAnalyticsViaRest(surveyId);
      if (rest) {
        rawPayload = rest;
        source = "rest";
        message = "Synced via Flashpoint REST analytics + responses";
        log.info("sync", "REST analytics ok", {
          hasFrequencies: Array.isArray(rest.frequencies) || !!rest.frequencies,
          responseCount: Array.isArray(rest.responses)
            ? rest.responses.length
            : Array.isArray(rest.response_ids)
              ? rest.response_ids.length
              : 0,
        });
      }
    } catch (err) {
      log.warn("sync", "REST analytics failed — will try orchestrator", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2) Fall back to tool_survey narration (~$0.50)
  if (!rawPayload) {
    try {
      const result = await runResearch({
        systemPrompt: [
          "You sync Flashpoint survey analytics for a dashboard.",
          "Use tool_survey once with survey_id to call get_all_frequencies and list_responses (status=complete).",
          "Return ONLY compact JSON (no prose) shaped like:",
          '{"survey_id":"...","n_responses":N,"response_ids":["..."],"frequencies":[{"text":"Q...","distribution":[{"value":"...","count":1}]}]}',
          "Or the map form: frequencies: { \"Q1\": { \"n\": N, \"Option\": count } }.",
        ].join("\n"),
        userGoal: `For survey_id=${surveyId}, return get_all_frequencies + complete response ids as JSON only.`,
        maxBudgetUsdc: 0.55,
        maxSteps: 6,
      });
      spentUsdc = result.spentUsdc;
      message = result.output;
      rawPayload = extractJsonObject(result.output);
      source = "orchestrator";
      log.info("sync", "orchestrator analytics parsed", {
        hasPayload: !!rawPayload,
        spentUsdc,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (/budget/i.test(errMsg)) {
        return {
          ok: false,
          surveyId,
          upsertedResponses: 0,
          message: errMsg,
          spentUsdc,
          source,
        };
      }
      message = `Sync degraded: ${errMsg}`;
      log.warn("sync", message);
    }
  }

  if (!rawPayload) {
    const existing = await prisma.analyticsSnapshot.findFirst({
      where: { surveyId, sourceType: "QR_REAL" },
    });
    if (existing) {
      // Re-normalize existing snapshot so chart parser upgrades in place
      rawPayload = extractJsonObject(existing.rawJson) ?? JSON.parse(existing.rawJson);
      message = message || "Re-normalized existing snapshot (no new Flashpoint pull)";
      source = source === "none" ? "none" : source;
    } else {
      return {
        ok: false,
        surveyId,
        upsertedResponses: 0,
        message: message || "Could not fetch analytics from Flashpoint",
        spentUsdc,
        source,
      };
    }
  }

  const normalized = normalizeAnalyticsPayload(rawPayload);
  await upsertAnalyticsSnapshot({
    surveyId,
    sourceType: "QR_REAL",
    rawJson: JSON.stringify(normalized.raw),
  });

  let upsertedResponses = 0;
  const campaignForRedeem =
    campaign ??
    (await prisma.campaign.findFirst({
      where: { shopId: shop.id, surveyId },
      orderBy: { createdAt: "desc" },
    }));

  if (campaignForRedeem) {
    const synced = await syncResponseIdsForCampaign({
      campaignId: campaignForRedeem.id,
      responseIds: normalized.responseIds,
    });
    upsertedResponses = synced.upserted;
    log.info("sync", "response ids synced", {
      found: normalized.responseIds.length,
      upserted: upsertedResponses,
      campaignId: campaignForRedeem.id,
    });
  } else {
    log.warn("sync", "no campaign row — skipped redemption upserts", {
      surveyId,
      responseIds: normalized.responseIds.length,
    });
  }

  log.info("sync", "analytics sync done", {
    surveyId,
    upsertedResponses,
    spentUsdc,
    source,
    chartBuckets: normalized.buckets.length,
    chartQuestion: normalized.question,
  });

  return {
    ok: true,
    surveyId,
    upsertedResponses,
    message:
      message ||
      `Synced ${normalized.totalResponses ?? normalized.responseIds.length} responses (${source})`,
    spentUsdc,
    source,
  };
}

async function fetchSurveyAnalyticsViaRest(surveyId: string): Promise<{
  survey_id: string;
  n_responses?: number;
  response_ids: string[];
  responses: unknown[];
  frequencies: unknown;
} | null> {
  // Budget 0 — REST GETs are not x402-priced in our client estimates.
  const client = new FlashpointMCPClient({
    maxBudgetUsdc: 0.01,
    clientName: "shelfpulse-analytics-sync",
  });

  const [freqRes, respRes, summaryRes] = await Promise.all([
    client.restGet(`/api/v1/surveys/${surveyId}/analytics/frequencies`),
    client.restGet(
      `/api/v1/surveys/${surveyId}/responses?status=complete&limit=100&offset=0`,
    ),
    client.restGet(`/api/v1/surveys/${surveyId}/analytics`),
  ]);

  if (!freqRes.ok && !respRes.ok) {
    log.warn("sync", "REST both endpoints failed", {
      freqStatus: freqRes.status,
      respStatus: respRes.status,
    });
    return null;
  }

  const responsesBody = respRes.json as
    | { responses?: unknown[]; total?: number; items?: unknown[] }
    | unknown[]
    | null;
  const responses = Array.isArray(responsesBody)
    ? responsesBody
    : Array.isArray(responsesBody?.responses)
      ? responsesBody.responses
      : Array.isArray(responsesBody?.items)
        ? responsesBody.items
        : [];

  const response_ids = extractResponseIds({
    responses,
    response_ids: Array.isArray(responsesBody)
      ? []
      : (responsesBody as { response_ids?: string[] })?.response_ids,
  });

  // Also pull ids from response objects' id fields
  for (const r of responses) {
    if (r && typeof r === "object") {
      const id = (r as { id?: string; response_id?: string }).response_id
        ?? (r as { id?: string }).id;
      if (typeof id === "string" && id.length > 8) response_ids.push(id);
    }
  }

  const uniqueIds = [...new Set(response_ids)];
  const summary = summaryRes.json as { total_responses?: number; complete?: number } | null;
  const n_responses =
    summary?.complete ??
    summary?.total_responses ??
    (typeof (responsesBody as { total?: number })?.total === "number"
      ? (responsesBody as { total: number }).total
      : uniqueIds.length);

  return {
    survey_id: surveyId,
    n_responses,
    response_ids: uniqueIds,
    responses,
    frequencies: freqRes.ok ? freqRes.json : [],
  };
}
