import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { getActiveCampaign, listCampaigns } from "@/server/campaigns";

export async function GET() {
  try {
    log.info("api", "GET /api/campaigns");
    const shop = await requireOwnedShop();
    const [active, campaigns] = await Promise.all([
      getActiveCampaign(shop.id),
      listCampaigns(shop.id),
    ]);
    log.info("api", "GET /api/campaigns ok", {
      activeId: active?.id ?? null,
      count: campaigns.length,
    });
    return NextResponse.json({
      shop,
      active: active && publicCampaign(active),
      campaigns: campaigns.map(publicCampaign),
    });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/campaigns 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}

function publicCampaign(campaign: Awaited<ReturnType<typeof listCampaigns>>[number]) {
  const { claimKey: _claimKey, conversationId: _conversationId, ...result } = campaign;
  return result;
}
