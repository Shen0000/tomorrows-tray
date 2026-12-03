import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { listShopSurveys } from "@/server/surveys";

export async function GET(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const cursor = new URL(request.url).searchParams.get("cursor");
    if (cursor !== null && !/^(campaign|research):[a-z0-9]{1,64}$/i.test(cursor)) {
      return NextResponse.json({ error: "Invalid history cursor." }, { status: 400 });
    }
    const history = await listShopSurveys(shop.id, cursor);
    return history
      ? NextResponse.json(history, { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "Survey history page not found." }, { status: 404 });
  } catch (error) {
    const access = ownerAccessResponse(error);
    if (access) return access;
    log.error("api", "GET /api/surveys failed", { error: String(error) });
    return NextResponse.json({ error: "Could not load surveys." }, { status: 500 });
  }
}
