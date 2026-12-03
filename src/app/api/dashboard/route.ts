import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { listWasteLogsToday } from "@/server/waste";
import { getActiveCampaign } from "@/server/campaigns";
import { getLatestSnapshotPair, parseFrequencies } from "@/server/analytics";
import { flashpointResearchMode, legacyResearchMode } from "@/server/researchPolicy";
import { prisma } from "@/server/db";

export async function GET() {
  try {
    log.info("api", "GET /api/dashboard");
    const shop = await requireOwnedShop();
    const [logs, active] = await Promise.all([
      listWasteLogsToday(shop.id),
      getActiveCampaign(shop.id),
    ]);

    const surveyId = active?.surveyId ?? null;
    const panelId = shop.syntheticSurveyId === surveyId ? shop.syntheticPanelId : null;
    const [pair, verifiedClaims] = await Promise.all([
      surveyId ? getLatestSnapshotPair(shop.id, surveyId, panelId) : { qr: null, synthetic: null },
      active ? prisma.redemption.count({
        where: { campaignId: active.id, verifiedAt: { not: null } },
      }) : 0,
    ]);
    const chart = {
      qr: pair.qr ? parseFrequencies(pair.qr.rawJson) : null,
      synthetic: pair.synthetic ? parseFrequencies(pair.synthetic.rawJson) : null,
    };
    const metrics = {
      wasteToday: logs.length,
      qrResponses: Math.max(chart.qr?.totalResponses ?? 0, verifiedClaims),
      syntheticCompletes: chart.synthetic?.totalResponses ?? null,
    };
    log.info("api", "GET /api/dashboard ok", {
      shopId: shop.id,
      metrics,
      activeCampaignId: active?.id ?? null,
      surveyId,
    });

    return NextResponse.json({
      shop,
      metrics,
      legacyResearchMode: legacyResearchMode(),
      flashpointResearchMode: flashpointResearchMode(),
      logs,
      activeCampaign: active && { id: active.id, surveyId: active.surveyId, publicLinkUrl: active.publicLinkUrl },
      chart,
    });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/dashboard 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
