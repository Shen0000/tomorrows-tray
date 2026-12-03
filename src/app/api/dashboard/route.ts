import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { listWasteLogsToday } from "@/server/waste";
import { getActiveCampaign } from "@/server/campaigns";
import { getLatestSnapshotPair, parseFrequencies } from "@/server/analytics";
import { flashpointResearchMode, legacyResearchMode } from "@/server/researchPolicy";
import { parseMailingEmails } from "@/server/mailing";
import { prisma } from "@/server/db";

function cachedActionItems(shop: {
  actionItemsJson: string | null;
  actionItemsGeneratedAt: Date | null;
}) {
  if (!shop.actionItemsJson || !shop.actionItemsGeneratedAt) return null;
  try {
    const parsed = JSON.parse(shop.actionItemsJson) as { items?: unknown };
    if (!Array.isArray(parsed.items) || !parsed.items.every((item) => typeof item === "string")) {
      return null;
    }
    return {
      items: parsed.items as string[],
      generatedAt: shop.actionItemsGeneratedAt.toISOString(),
      stale: Date.now() - shop.actionItemsGeneratedAt.getTime() > 30 * 60 * 1000,
      source: "cache" as const,
    };
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    log.info("api", "GET /api/dashboard");
    const shop = await requireOwnedShop();
    const [logs, active] = await Promise.all([
      listWasteLogsToday(shop.id),
      getActiveCampaign(shop.id),
    ]);

    const surveyId = active?.surveyId ?? null;
    const emailPanelId = active?.emailPanelId ?? active?.emailListId ?? null;
    const [pair, verifiedClaims] = await Promise.all([
      surveyId ? getLatestSnapshotPair(shop.id, surveyId, emailPanelId) : { qr: null, email: null },
      active ? prisma.redemption.count({
        where: { campaignId: active.id, verifiedAt: { not: null } },
      }) : 0,
    ]);
    const actionItems = cachedActionItems(shop);
    const chart = {
      qr: pair.qr ? parseFrequencies(pair.qr.rawJson) : null,
      email: pair.email ? parseFrequencies(pair.email.rawJson) : null,
    };
    const metrics = {
      wasteToday: logs.length,
      qrResponses: Math.max(chart.qr?.totalResponses ?? 0, verifiedClaims),
      emailResponses: chart.email?.totalResponses ?? null,
    };
    log.info("api", "GET /api/dashboard ok", {
      shopId: shop.id,
      metrics,
      activeCampaignId: active?.id ?? null,
      surveyId,
    });

    return NextResponse.json({
      shop: {
        id: shop.id,
        name: shop.name,
        zipCode: shop.zipCode,
        timezone: shop.timezone,
        menuItems: shop.menuItems,
      },
      metrics,
      legacyResearchMode: legacyResearchMode(),
      flashpointResearchMode: flashpointResearchMode(),
      logs,
      mailingEmails: parseMailingEmails(shop.mailingEmails),
      actionItems,
      activeCampaign: active && {
        id: active.id,
        surveyId: active.surveyId,
        publicLinkUrl: active.publicLinkUrl,
        emailListId: active.emailListId,
        emailPanelId: active.emailPanelId,
      },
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
