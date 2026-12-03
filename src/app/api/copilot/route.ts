import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { z } from "zod";
import { log } from "@/lib/log";
import { runCopilotAction } from "@/server/copilot/actions";

const bodySchema = z.object({
  action: z.enum(["pulse_survey"]),
});

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const json = (await request.json()) as unknown;
    const { action } = bodySchema.parse(json);
    log.info("api", "POST /api/copilot", { action });
    const result = await runCopilotAction(action, shop);

    if (!result.ok && result.code === "PAID_RESEARCH_DISABLED") {
      return NextResponse.json(result, { status: 403 });
    }
    if (!result.ok && result.code === "BUDGET_EXCEEDED") {
      log.warn("api", "POST /api/copilot → 402", { action, code: result.code });
      return NextResponse.json(result, { status: 402 });
    }
    if (!result.ok && result.code === "SURVEY_SAVE_FAILED") {
      return NextResponse.json(result, { status: 503 });
    }
    if (!result.ok) {
      log.warn("api", "POST /api/copilot → 400", {
        action,
        code: result.code,
        error: result.error,
      });
      return NextResponse.json(result, { status: 400 });
    }
    log.info("api", "POST /api/copilot → 200", {
      action,
      spentUsdc: result.spentUsdc,
      surveyId: result.surveyId,
    });
    return NextResponse.json(result);
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    if (err instanceof z.ZodError) {
      log.warn("api", "POST /api/copilot invalid body", err.flatten());
      return NextResponse.json(
        { error: "Invalid body", details: err.flatten() },
        { status: 400 },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "POST /api/copilot 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
