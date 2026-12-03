import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { getActiveCampaign, listCampaigns } from "@/server/campaigns";
import { getDemoShop } from "@/server/shops";

export async function GET() {
  try {
    log.info("api", "GET /api/campaigns");
    const shop = await getDemoShop();
    const [active, campaigns] = await Promise.all([
      getActiveCampaign(shop.id),
      listCampaigns(shop.id),
    ]);
    log.info("api", "GET /api/campaigns ok", {
      activeId: active?.id ?? null,
      count: campaigns.length,
    });
    return NextResponse.json({ shop, active, campaigns });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/campaigns 500", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
