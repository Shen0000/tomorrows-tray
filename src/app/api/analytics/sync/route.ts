import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { syncAnalytics } from "@/server/analyticsSync";

export async function POST() {
  try {
    log.info("api", "POST /api/analytics/sync");
    const result = await syncAnalytics(await requireOwnedShop());
    if (!result.ok && /budget/i.test(result.message)) {
      log.warn("api", "POST /api/analytics/sync → 402", result);
      return NextResponse.json(result, { status: 402 });
    }
    if (!result.ok) {
      log.warn("api", "POST /api/analytics/sync → 400", result);
      return NextResponse.json(result, { status: 400 });
    }
    log.info("api", "POST /api/analytics/sync → 200", {
      surveyId: result.surveyId,
      upsertedResponses: result.upsertedResponses,
      spentUsdc: result.spentUsdc,
    });
    return NextResponse.json(result);
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "POST /api/analytics/sync 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
