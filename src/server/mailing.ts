import { z } from "zod";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { needsFlashpointConfirm, looksLikeEmailSendGate } from "@/lib/orchestrator";
import { log } from "@/lib/log";
import { extractConversationId } from "./flashpoint/parse";
import { reserveDemoBudget } from "./flashpoint/demoBudget";
import { flashpointResearchMode } from "./researchPolicy";
import { prisma } from "./db";
import { resolveShopSurvey } from "./surveys";

/** Prepare = one tool_survey (~$0.50). */
const EMAIL_SEND_BUDGET_USDC = 0.5;
/** Per confirm attempt (~$0.50). Reserve this each loop so unused budget is not locked. */
const EMAIL_CALL_USDC = 0.5;
/** Owner approve may need stacked Flashpoint confirm gates. */
const MAX_EMAIL_CONFIRMS = 3;
const EMAIL_CONFIRM_CLIENT_BUDGET_USDC = EMAIL_CALL_USDC * MAX_EMAIL_CONFIRMS;

export const mailingEmailsSchema = z
  .array(z.string().trim().email().max(254))
  .min(1, "Add at least one email.")
  .max(50, "Keep the list to 50 addresses for MCP sends.");

export function parseMailingEmails(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    const decoded = mailingEmailsSchema.safeParse(parsed);
    return decoded.success ? [...new Set(decoded.data.map((e) => e.toLowerCase()))] : [];
  } catch {
    return [];
  }
}

export function normalizeEmailList(input: string[]): string[] {
  return [...new Set(mailingEmailsSchema.parse(input).map((e) => e.toLowerCase()))];
}

export async function saveShopMailingEmails(shopId: string, emails: string[]) {
  const normalized = normalizeEmailList(emails);
  await prisma.shop.update({
    where: { id: shopId },
    data: { mailingEmails: JSON.stringify(normalized) },
  });
  return normalized;
}

export function extractEmailListId(text: string): string | null {
  const patterns = [
    /"email_list_id"\s*:\s*"([^"]+)"/i,
    /"list_id"\s*:\s*"(el_[^"]+)"/i,
    /\bemail[_ ]list(?: id)?[:\s]+(el_[a-zA-Z0-9_-]+)/i,
    /\b(el_[a-zA-Z0-9-]{6,})\b/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function extractPanelId(text: string): string | null {
  const patterns = [
    /"panel_id"\s*:\s*"([^"]+)"/i,
    /\bpanel(?: id)?[:\s]+((?:pnl_|panel_)[a-zA-Z0-9_-]+)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m?.[1] && m[1] !== "open") return m[1];
  }
  return extractEmailListId(text);
}

/** Flatten nested MCP / surveys-agent envelopes so regexes see the agent prose. */
export function emailReplyText(content: string): string {
  if (!content) return "";
  const chunks: string[] = [content];
  try {
    const parsed: unknown = JSON.parse(content);
    const walk = (value: unknown, depth: number) => {
      if (depth > 8 || value == null) return;
      if (typeof value === "string") {
        chunks.push(value);
        if (value.trim().startsWith("{") || value.trim().startsWith("[")) {
          try {
            walk(JSON.parse(value), depth + 1);
          } catch {
            /* plain text */
          }
        }
        return;
      }
      if (Array.isArray(value)) {
        for (const item of value) walk(item, depth + 1);
        return;
      }
      if (typeof value === "object") {
        for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
          if (
            /^(message|text|content|output|reply|status|sending_status|email_list_id|list_id|panel_id|sent_count)$/i.test(
              key,
            ) ||
            typeof nested === "string" ||
            typeof nested === "object"
          ) {
            walk(nested, depth + 1);
          }
        }
      }
    };
    walk(parsed, 0);
  } catch {
    /* not JSON */
  }
  return chunks.join("\n");
}

function awaitingEmailSendGate(content: string): boolean {
  const text = emailReplyText(content);
  if (looksLikeEmailSendGate(text)) return true;
  if (needsFlashpointConfirm(text) && /\b(?:send|email|invitation|invite|list)\b/i.test(text)) {
    return true;
  }
  return /["'](?:sending_status|status)["']\s*:\s*["'](?:draft|pending|awaiting_send_confirmation|awaiting_confirmation)["']/i.test(
    text,
  );
}

/** True when Flashpoint reports invitations were actually delivered. */
export function hasEmailSendCompleted(content: string): boolean {
  const text = emailReplyText(content);
  if (!text) return false;
  if (/"sending_status"\s*:\s*"(?:draft|pending|queued|validating)"/i.test(text)) return false;
  if (awaitingEmailSendGate(content) && !/"sending_status"\s*:\s*"sent"/i.test(text)) return false;
  if (/"sending_status"\s*:\s*"sent"/i.test(text)) return true;
  if (/"sent_count"\s*:\s*([1-9]\d*)\b/.test(text)) return true;
  return /\b(?:emails? (?:have been |were )?sent|invitations? (?:have been |were )?sent|successfully sent|send(?:ing)? complete)\b/i.test(
    text,
  );
}

/** Still waiting on an owner/agent confirm before invitations go out. */
export function stillNeedsEmailSendConfirm(content: string): boolean {
  if (!content || hasEmailSendCompleted(content)) return false;
  return awaitingEmailSendGate(content);
}

function isDemoBudgetError(err: unknown): boolean {
  return err instanceof Error && /demo budget exceeded/i.test(err.message);
}

export type EmailSendPreview = {
  ok: true;
  sent?: false;
  surveyId: string;
  conversationId: string;
  emailCount: number;
  message: string;
  spentUsdc: number;
  needsConfirm: boolean;
  code?: "NEEDS_EMAIL_CONFIRM";
};

export type EmailSendResult =
  | EmailSendPreview
  | {
      ok: true;
      sent: true;
      surveyId: string;
      emailListId: string | null;
      emailPanelId: string | null;
      message: string;
      spentUsdc: number;
    }
  | { ok: false; error: string; code: string; spentUsdc?: number; conversationId?: string; surveyId?: string };

function sendBrief(surveyId: string, emails: string[]) {
  return [
    `For survey_id ${surveyId} (must already be published/active): create an email distribution list with ONLY these exact recipient addresses (do not invent or add others):`,
    emails.join(", "),
    "Compose a short friendly invitation template that includes {{SURVEY_LINK}}.",
    "Then call send_email_list (or equivalent) and STOP on the send confirmation card — do not send until confirmed.",
    "Do not recruit paid panels, do not create synthetic respondents, do not delete or edit questions.",
    'Return JSON including survey_id, conversation_id, email_list_id, recipient count, and sending_status ("draft" while awaiting confirm, "sent" after delivery).',
  ].join("\n");
}

function summarizeForOwner(content: string, fallback: string): string {
  const compact = content.replace(/\s+/g, " ").trim();
  if (compact.length < 280 && !compact.startsWith("{")) return compact || fallback;
  if (hasEmailSendCompleted(content)) {
    const listId = extractEmailListId(content);
    return listId
      ? `Invitations sent (email list ${listId}).`
      : "Invitations sent via Flashpoint.";
  }
  if (stillNeedsEmailSendConfirm(content)) {
    return "Flashpoint is ready to send but still needs confirmation.";
  }
  return fallback;
}

export async function prepareSurveyEmailSend(
  shopId: string,
  emails: string[],
  surveyId: string,
): Promise<EmailSendResult> {
  const mode = flashpointResearchMode();
  if (!mode) {
    return { ok: false, error: "Configure Flashpoint to send survey emails.", code: "PAID_RESEARCH_DISABLED" };
  }

  const target = await resolveShopSurvey(shopId, surveyId);
  if (!target?.publicLinkUrl) {
    return { ok: false, error: "Choose a published survey from your history.", code: "NO_LIVE_SURVEY" };
  }
  const campaign = target.source === "campaign" ? target.campaign : null;

  let recipients: string[];
  try {
    recipients = normalizeEmailList(emails);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof z.ZodError ? err.errors[0]?.message ?? "Invalid emails" : "Invalid emails",
      code: "INVALID_EMAILS",
    };
  }

  if (mode === "mock") {
    return {
      ok: true,
      surveyId: target.surveyId,
      conversationId: "conv_email_mock_001",
      emailCount: recipients.length,
      message: `Ready to email ${recipients.length} address(es). Approve to send (demo).`,
      spentUsdc: 0,
      needsConfirm: true,
    };
  }

  try {
    await reserveDemoBudget(EMAIL_SEND_BUDGET_USDC);
  } catch (err) {
    if (isDemoBudgetError(err)) {
      return {
        ok: false,
        error:
          "Local DEMO_MAX_USDC budget is exhausted. Raise DEMO_MAX_USDC or reset the DemoBudget row, then try again.",
        code: "DEMO_BUDGET_EXCEEDED",
      };
    }
    throw err;
  }
  const client = new FlashpointMCPClient({
    maxBudgetUsdc: EMAIL_SEND_BUDGET_USDC,
    clientName: "tomorrows-tray-email-send",
    toolTimeoutMs: 610_000,
  });

  const result = await client.callTool("tool_survey", {
    survey_id: target.surveyId,
    brief: sendBrief(target.surveyId, recipients),
  });

  if (result.isError) {
    return {
      ok: false,
      error: result.content || "Flashpoint could not prepare the email send.",
      code: "FLASHPOINT_ERROR",
      spentUsdc: result.chargedUsdc,
    };
  }

  if (hasEmailSendCompleted(result.content)) {
    // Unusual on prepare, but treat as done if the agent somehow sent without our confirm UI.
    const emailListId = extractEmailListId(result.content);
    const emailPanelId = extractPanelId(result.content) ?? emailListId;
    if (campaign) {
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: {
          emailListId: emailListId ?? campaign.emailListId,
          emailPanelId: emailPanelId ?? campaign.emailPanelId,
        },
      });
    }
    await saveShopMailingEmails(shopId, recipients);
    return {
      ok: true,
      sent: true,
      surveyId: target.surveyId,
      emailListId,
      emailPanelId,
      message: summarizeForOwner(result.content, `Sent to ${recipients.length} address(es).`),
      spentUsdc: result.chargedUsdc,
    };
  }

  const conversationId =
    result.conversationId ?? extractConversationId(result.content) ?? null;
  if (!conversationId) {
    return {
      ok: false,
      error: "Flashpoint did not return a conversation_id for the send confirm.",
      code: "MISSING_CONVERSATION",
      spentUsdc: result.chargedUsdc,
    };
  }

  const needsConfirm =
    stillNeedsEmailSendConfirm(result.content) ||
    needsFlashpointConfirm(result.content) ||
    looksLikeEmailSendGate(result.content);

  log.info("mailing", "email send prepared", {
    shopId,
    surveyId: target.surveyId,
    emailCount: recipients.length,
    needsConfirm,
    spentUsdc: result.chargedUsdc,
  });

  return {
    ok: true,
    surveyId: target.surveyId,
    conversationId,
    emailCount: recipients.length,
    message: summarizeForOwner(
      result.content,
      `Ready to email ${recipients.length} address(es). Approve to send.`,
    ),
    spentUsdc: result.chargedUsdc,
    needsConfirm: needsConfirm || true,
  };
}

export async function confirmSurveyEmailSend(opts: {
  shopId: string;
  surveyId: string;
  conversationId: string;
  emails: string[];
}): Promise<EmailSendResult> {
  const mode = flashpointResearchMode();
  if (!mode) {
    return { ok: false, error: "Configure Flashpoint to send survey emails.", code: "PAID_RESEARCH_DISABLED" };
  }

  const target = await resolveShopSurvey(opts.shopId, opts.surveyId);
  if (!target?.publicLinkUrl) {
    return { ok: false, error: "Survey not found. Prepare the send again.", code: "SURVEY_MISMATCH" };
  }
  const campaign = target.source === "campaign" ? target.campaign : null;

  let recipients: string[];
  try {
    recipients = normalizeEmailList(opts.emails);
  } catch {
    return { ok: false, error: "Invalid emails", code: "INVALID_EMAILS" };
  }

  if (mode === "mock") {
    const emailListId = `el_mock_${target.id.slice(-8)}`;
    if (campaign) {
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { emailListId, emailPanelId: emailListId },
      });
    }
    await saveShopMailingEmails(opts.shopId, recipients);
    return {
      ok: true,
      sent: true,
      surveyId: opts.surveyId,
      emailListId,
      emailPanelId: emailListId,
      message: `Demo send complete to ${recipients.length} address(es).`,
      spentUsdc: 0,
    };
  }

  const client = new FlashpointMCPClient({
    maxBudgetUsdc: EMAIL_CONFIRM_CLIENT_BUDGET_USDC,
    clientName: "tomorrows-tray-email-confirm",
    toolTimeoutMs: 610_000,
  });

  let conversationId = opts.conversationId;
  let latest = "";
  let spentUsdc = 0;

  for (let i = 0; i < MAX_EMAIL_CONFIRMS; i++) {
    const remaining = Number((EMAIL_CONFIRM_CLIENT_BUDGET_USDC - spentUsdc).toFixed(6));
    if (remaining < EMAIL_CALL_USDC) break;

    try {
      // Reserve one call at a time so a partial drain does not lock unused DEMO_MAX_USDC.
      await reserveDemoBudget(EMAIL_CALL_USDC);
    } catch (err) {
      if (isDemoBudgetError(err)) {
        return {
          ok: false,
          error:
            "Local DEMO_MAX_USDC budget is exhausted. Raise DEMO_MAX_USDC or reset the DemoBudget row, then approve again.",
          code: "DEMO_BUDGET_EXCEEDED",
          spentUsdc,
          conversationId,
          surveyId: opts.surveyId,
        };
      }
      throw err;
    }

    log.info("mailing", "email confirm attempt", {
      attempt: i + 1,
      maxConfirms: MAX_EMAIL_CONFIRMS,
      conversationId,
      surveyId: opts.surveyId,
    });

    const result = await client.callTool("tool_survey", {
      survey_id: opts.surveyId,
      conversation_id: conversationId,
      // Keep brief exactly "confirm" after the first attempt — Flashpoint gates match on that.
      brief: "confirm",
    });
    spentUsdc = Number((spentUsdc + result.chargedUsdc).toFixed(6));
    latest = result.content;
    if (result.conversationId) conversationId = result.conversationId;

    if (result.isError) {
      const weekly = /email_weekly_cap/i.test(result.content);
      return {
        ok: false,
        error: weekly
          ? "Flashpoint weekly email cap reached. Try again after the Monday reset or ask Flashpoint to raise the limit."
          : result.content || "Flashpoint could not confirm the email send.",
        code: weekly ? "EMAIL_WEEKLY_CAP" : "FLASHPOINT_ERROR",
        spentUsdc,
        conversationId,
        surveyId: opts.surveyId,
      };
    }

    if (hasEmailSendCompleted(latest)) {
      const emailListId = extractEmailListId(emailReplyText(latest));
      const emailPanelId = extractPanelId(emailReplyText(latest)) ?? emailListId;
      if (campaign) {
        await prisma.campaign.update({
          where: { id: campaign.id },
          data: {
            emailListId: emailListId ?? campaign.emailListId,
            emailPanelId: emailPanelId ?? campaign.emailPanelId,
          },
        });
      }
      await saveShopMailingEmails(opts.shopId, recipients);

      log.info("mailing", "email send confirmed", {
        shopId: opts.shopId,
        surveyId: opts.surveyId,
        emailListId,
        emailPanelId,
        attempts: i + 1,
        spentUsdc,
      });

      return {
        ok: true,
        sent: true,
        surveyId: opts.surveyId,
        emailListId,
        emailPanelId,
        message: summarizeForOwner(latest, `Sent to ${recipients.length} address(es).`),
        spentUsdc,
      };
    }

    // Owner already approved in the UI — keep draining ambiguous / stacked gates until
    // send evidence appears or the confirm budget is used up.
    log.info("mailing", "email confirm not yet sent — continuing", {
      attempt: i + 1,
      stillNeedsConfirm: stillNeedsEmailSendConfirm(latest),
      preview: log.preview(emailReplyText(latest), 240),
    });
  }

  log.warn("mailing", "email send still awaiting confirm", {
    shopId: opts.shopId,
    surveyId: opts.surveyId,
    conversationId,
    spentUsdc,
    preview: log.preview(emailReplyText(latest) || latest, 280),
  });

  return {
    ok: true,
    sent: false,
    needsConfirm: true,
    code: "NEEDS_EMAIL_CONFIRM",
    surveyId: opts.surveyId,
    conversationId,
    emailCount: recipients.length,
    message:
      "Flashpoint still needs another confirmation to finish sending. Approve again to continue (no new list).",
    spentUsdc,
  };
}
