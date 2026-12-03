import { ownerAccessResponse, requireOwnedShop } from "@/server/ownerAccess";
import { NextResponse } from "next/server";
import { z } from "zod";
import { log } from "@/lib/log";
import {
  confirmSurveyEmailSend,
  mailingEmailsSchema,
  parseMailingEmails,
  prepareSurveyEmailSend,
  saveShopMailingEmails,
} from "@/server/mailing";

const saveSchema = z.object({
  action: z.literal("save"),
  emails: mailingEmailsSchema,
});

const prepareSchema = z.object({
  action: z.literal("prepare"),
  emails: mailingEmailsSchema,
  surveyId: z.string().min(6).max(128),
});

const confirmSchema = z.object({
  action: z.literal("confirm"),
  emails: mailingEmailsSchema,
  surveyId: z.string().min(6).max(128),
  conversationId: z.string().min(6).max(128),
});

const bodySchema = z.discriminatedUnion("action", [saveSchema, prepareSchema, confirmSchema]);

export async function GET() {
  try {
    const shop = await requireOwnedShop();
    return NextResponse.json({ emails: parseMailingEmails(shop.mailingEmails) });
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const shop = await requireOwnedShop();
    const body = bodySchema.parse(await request.json());
    log.info("api", "POST /api/mailing", { action: body.action, shopId: shop.id });

    if (body.action === "save") {
      const emails = await saveShopMailingEmails(shop.id, body.emails);
      return NextResponse.json({ ok: true, emails });
    }

    if (body.action === "prepare") {
      const result = await prepareSurveyEmailSend(shop.id, body.emails, body.surveyId);
      if (!result.ok) {
        const status =
          result.code === "PAID_RESEARCH_DISABLED"
            ? 403
            : result.code === "DEMO_BUDGET_EXCEEDED"
              ? 429
              : 400;
        return NextResponse.json(result, { status });
      }
      return NextResponse.json(result);
    }

    const result = await confirmSurveyEmailSend({
      shopId: shop.id,
      surveyId: body.surveyId,
      conversationId: body.conversationId,
      emails: body.emails,
    });
    if (!result.ok) {
      const status =
        result.code === "EMAIL_WEEKLY_CAP" || result.code === "DEMO_BUDGET_EXCEEDED"
          ? 429
          : 400;
      return NextResponse.json(result, { status });
    }
    // Incomplete send keeps HTTP 200 so the UI can re-approve on the same conversation.
    return NextResponse.json(result);
  } catch (err) {
    const access = ownerAccessResponse(err);
    if (access) return access;
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid body", details: err.flatten() }, { status: 400 });
    }
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "POST /api/mailing 500", { message });
    return NextResponse.json({ error: "Could not complete the request." }, { status: 500 });
  }
}
