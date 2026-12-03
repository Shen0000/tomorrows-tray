import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { extractFlashpointAgentJson } from "@/lib/flashpointAgentText";
import { log } from "@/lib/log";
import {
  normalizeAnalyticsPayload,
  upsertAnalyticsSnapshot,
} from "./analytics";
import { getActiveCampaign } from "./campaigns";
import { reserveDemoBudget } from "./flashpoint/demoBudget";
import { OPEN_PANEL } from "./flashpoint/surveyData";
import { flashpointResearchMode } from "./researchPolicy";
import type { ShopProfile } from "./shops";

const MCP_SYNC_USDC = 0.5;
const MCP_SYNC_TIMEOUT_MS = 610_000;

export async function refreshPanelSnapshot(shopId: string, surveyId: string, panelId: string) {
  const { snapshot } = await syncPanelSnapshot(shopId, surveyId, panelId);
  return snapshot;
}

/** MCP wallet analytics only (REST panel path removed). Prefer POST /api/surveys/sync. */
export async function syncPanelSnapshot(shopId: string, surveyId: string, panelId: string) {
  return syncPanelSnapshotViaMcp(shopId, surveyId, panelId);
}

async function syncPanelSnapshotViaMcp(shopId: string, surveyId: string, panelId: string) {
  if (flashpointResearchMode() === "mock") {
    const snapshot = await upsertAnalyticsSnapshot({
      shopId,
      surveyId,
      panelId,
      sourceType: panelId === OPEN_PANEL ? "QR_REAL" : "EMAIL_LIST",
      rawJson: JSON.stringify({
        total_responses: 4,
        frequencies: [{
          question_id: "Q1",
          text: "Would you come back later for your first choice?",
          total_responses: 4,
          distribution: [{ value: "Yes", count: 3 }, { value: "No", count: 1 }],
        }],
      }),
    });
    return { snapshot, chargedUsdc: 0, path: "mcp" as const };
  }

  if (flashpointResearchMode() !== "live") {
    throw new Error("Flashpoint MCP sync unavailable (wallet / paid research not configured).");
  }

  await reserveDemoBudget(MCP_SYNC_USDC);
  const client = new FlashpointMCPClient({
    maxBudgetUsdc: MCP_SYNC_USDC,
    clientName: "tomorrows-tray-analytics-mcp",
    toolTimeoutMs: MCP_SYNC_TIMEOUT_MS,
  });

  const open = panelId === OPEN_PANEL;
  const result = await client.callTool("tool_survey", {
    survey_id: surveyId,
    brief: [
      `Read only for survey_id ${surveyId}.`,
      open
        ? "Fetch get_analytics + get_all_frequencies scoped to panel_id=open (public-link / QR completes). Exclude synthetic and paid/recruited panels."
        : `Fetch get_analytics + get_all_frequencies scoped ONLY to first-party email list / panel_id=${panelId}. Exclude open/QR and synthetic panels.`,
      "Do not edit, publish, send email, recruit, or confirm any action.",
      'Return ONLY JSON (no prose): {"survey_id":"<id>","panel_id":"<panel>","complete":N,"frequencies":[{"question_id":"Q1","text":"<question>","total_responses":N,"distribution":[{"value":"<answer>","count":N}]}]}',
      "If that panel has no completes yet, return complete:0 and frequencies:[].",
    ].join(" "),
  });

  if (result.isError) {
    throw new Error(result.content || "Flashpoint MCP analytics sync failed.");
  }

  const parsed = extractFlashpointAgentJson(result.content);
  if (!parsed) {
    throw new Error("Flashpoint MCP sync did not return parseable analytics JSON.");
  }

  const { raw, totalResponses } = normalizeAnalyticsPayload(parsed);
  const snapshot = await upsertAnalyticsSnapshot({
    shopId,
    surveyId,
    panelId,
    sourceType: open ? "QR_REAL" : "EMAIL_LIST",
    rawJson: JSON.stringify(raw),
  });

  log.info("sync", "MCP panel analytics ok", {
    surveyId,
    panelId,
    chargedUsdc: result.chargedUsdc,
    totalResponses: totalResponses ?? null,
  });

  return {
    snapshot,
    chargedUsdc: result.chargedUsdc,
    path: "mcp" as const,
  };
}

/** @deprecated Prefer syncAllShopSurveys via POST /api/surveys/sync. */
export async function syncAnalytics(shop: ShopProfile) {
  const campaign = await getActiveCampaign(shop.id);
  const surveyId = campaign?.surveyId ?? null;
  const base = { surveyId, upsertedResponses: 0, spentUsdc: 0, path: "mcp" as const };
  if (!surveyId) return { ...base, ok: false, message: "Publish a survey before syncing." };

  const emailPanelId = campaign?.emailPanelId ?? campaign?.emailListId ?? null;
  const panels = emailPanelId ? [OPEN_PANEL, emailPanelId] : [OPEN_PANEL];

  let spentUsdc = 0;
  const failures: string[] = [];
  let demoBudgetExceeded = false;

  for (const panelId of panels) {
    const label = panelId === OPEN_PANEL ? "QR" : "Email";
    try {
      const synced = await syncPanelSnapshot(shop.id, surveyId, panelId);
      spentUsdc = Number((spentUsdc + synced.chargedUsdc).toFixed(6));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/demo budget exceeded/i.test(message)) demoBudgetExceeded = true;
      log.warn("sync", "panel analytics unavailable", {
        panelId,
        error: message,
      });
      failures.push(label);
    }
  }

  const result = { ...base, spentUsdc };

  if (failures.length === panels.length) {
    return {
      ...result,
      ok: false,
      message: demoBudgetExceeded
        ? "Local DEMO_MAX_USDC budget is exhausted. Raise DEMO_MAX_USDC or reset DemoBudget, then sync again."
        : `${failures.join(" and ")} analytics unavailable. Try Insights → Sync all responses.`,
    };
  }

  if (failures.length) {
    return {
      ...result,
      ok: true,
      message: `Synced via MCP; ${failures.join(" and ")} still unavailable.`,
    };
  }

  return {
    ...result,
    ok: true,
    message: "Analytics synced via Flashpoint MCP.",
  };
}
