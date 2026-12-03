import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { syncAllShopSurveys } from "@/server/surveys";

export const maxDuration = 800;

export async function POST() {
  try {
    const shop = await requireOwnedShop();
    log.info("api", "POST /api/surveys/sync", { shopId: shop.id });
    const result = await syncAllShopSurveys(shop.id);
    return NextResponse.json(result, { status: result.ok || result.results.length === 0 ? 200 : 207 });
  } catch (error) {
    const access = ownerAccessResponse(error);
    if (access) return access;
    log.error("api", "POST /api/surveys/sync failed", { error: String(error) });
    return NextResponse.json({ error: "Could not sync surveys." }, { status: 500 });
  }
}
