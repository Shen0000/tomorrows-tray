import { randomBytes } from "node:crypto";
import { log } from "@/lib/log";
import { prisma } from "./db";

function mintPromoCode(): string {
  return `SP-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export type ClaimResult =
  | {
      ok: true;
      promoCode: string;
      rewardOfferText: string;
      alreadyMinted: boolean;
      redemptionId: string;
    }
  | {
      ok: false;
      error: string;
      code: "MISSING_RESPONSE_ID" | "UNKNOWN_RESPONSE" | "NO_CAMPAIGN";
    };

/**
 * Mint a promo only when flashpointResponseId was previously synced into Redemption
 * (or create from a pending synced row). Bare unknown response_ids are rejected.
 */
export async function claimByResponseId(
  responseId: string | null | undefined,
): Promise<ClaimResult> {
  const id = typeof responseId === "string" ? responseId.trim() : "";
  log.info("claim", "claimByResponseId", { responseId: id || null });
  if (!id) {
    log.warn("claim", "missing response_id");
    return {
      ok: false,
      error: "response_id is required",
      code: "MISSING_RESPONSE_ID",
    };
  }

  const existing = await prisma.redemption.findUnique({
    where: { flashpointResponseId: id },
    include: { campaign: true },
  });

  if (!existing) {
    log.warn("claim", "unknown response_id — not synced", { responseId: id });
    return {
      ok: false,
      error: "Complete the survey first, then claim with a synced response_id.",
      code: "UNKNOWN_RESPONSE",
    };
  }

  if (existing.promoCode) {
    log.info("claim", "returning existing promo", {
      redemptionId: existing.id,
      promoCode: existing.promoCode,
    });
    return {
      ok: true,
      promoCode: existing.promoCode,
      rewardOfferText: existing.campaign.rewardOfferText,
      alreadyMinted: true,
      redemptionId: existing.id,
    };
  }

  const promoCode = mintPromoCode();
  const updated = await prisma.redemption.update({
    where: { id: existing.id },
    data: { promoCode },
    include: { campaign: true },
  });

  log.info("claim", "minted new promo", {
    redemptionId: updated.id,
    promoCode: updated.promoCode,
    campaignId: updated.campaignId,
  });

  return {
    ok: true,
    promoCode: updated.promoCode,
    rewardOfferText: updated.campaign.rewardOfferText,
    alreadyMinted: false,
    redemptionId: updated.id,
  };
}

/** Ensure a redemption row exists for a known Flashpoint response (from sync). */
export async function ensurePendingRedemption(opts: {
  campaignId: string;
  flashpointResponseId: string;
}): Promise<{ id: string; created: boolean }> {
  const existing = await prisma.redemption.findUnique({
    where: { flashpointResponseId: opts.flashpointResponseId },
  });
  if (existing) {
    return { id: existing.id, created: false };
  }

  try {
    const created = await prisma.redemption.create({
      data: {
        campaignId: opts.campaignId,
        flashpointResponseId: opts.flashpointResponseId,
        promoCode: "",
        redeemed: false,
      },
    });
    return { id: created.id, created: true };
  } catch {
    const raced = await prisma.redemption.findUniqueOrThrow({
      where: { flashpointResponseId: opts.flashpointResponseId },
    });
    return { id: raced.id, created: false };
  }
}
