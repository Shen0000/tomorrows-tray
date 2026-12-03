import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { getActionItems } from "@/server/actionItems";

export async function GET(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const force = new URL(request.url).searchParams.get("refresh") === "1";
    log.info("api", "GET /api/action-items", { shopId: shop.id, force });
    const items = await getActionItems(shop, { force });
    return NextResponse.json(items);
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/action-items 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
