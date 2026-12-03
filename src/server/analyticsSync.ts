import { log } from "@/lib/log";
import { normalizeAnalyticsPayload, upsertAnalyticsSnapshot } from "./analytics";
import { getActiveCampaign } from "./campaigns";
import { fetchPanelAnalytics, OPEN_PANEL } from "./flashpoint/surveyData";
import type { ShopProfile } from "./shops";

export async function refreshPanelSnapshot(shopId: string, surveyId: string, panelId: string) {
  const payload = await fetchPanelAnalytics(surveyId, panelId);
  const { raw } = normalizeAnalyticsPayload(payload);
  return upsertAnalyticsSnapshot({
    shopId,
    surveyId,
    panelId,
    sourceType: panelId === OPEN_PANEL ? "QR_REAL" : "SYNTHETIC",
    rawJson: JSON.stringify(raw),
  });
}

export async function syncAnalytics(shop: ShopProfile) {
  const campaign = await getActiveCampaign(shop.id);
  const surveyId = campaign?.surveyId ?? null;
  const result = { surveyId, upsertedResponses: 0, spentUsdc: 0, source: "rest" as const };
  if (!surveyId) return { ...result, ok: false, message: "Publish a survey before syncing." };

  const panelId = shop.syntheticSurveyId === surveyId ? shop.syntheticPanelId : null;
  const panels = panelId ? [OPEN_PANEL, panelId] : [OPEN_PANEL];
  const synced = await Promise.allSettled(
    panels.map((id) => refreshPanelSnapshot(shop.id, surveyId, id)),
  );
  const failures = synced.flatMap((item, i) => {
    if (item.status === "fulfilled") return [];
    log.warn("sync", "panel analytics unavailable", { panelId: panels[i], error: String(item.reason) });
    return [panels[i] === OPEN_PANEL ? "QR" : "Synthetic"];
  });
  return failures.length
    ? { ...result, ok: false, message: `${failures.join(" and ")} analytics unavailable. Try syncing again.` }
    : { ...result, ok: true, message: "Analytics synced." };
}
