import { randomBytes } from "node:crypto";
import { usesDemoShop } from "@/lib/demoMode";
import { prisma } from "./db";
import { getDemoShop } from "./shops";
import { getActiveCampaign } from "./campaigns";
import { verifyPublicResponse } from "./flashpoint/surveyData";

export type ClaimResult =
  | {
      ok: true;
      promoCode: string;
      rewardOfferText: string;
      alreadyMinted: boolean;
      redemptionId: string;
      redeemed: boolean;
    }
  | {
      ok: false;
      error: string;
      code: "MISSING_RESPONSE_ID" | "UNKNOWN_RESPONSE" | "VERIFY_UNAVAILABLE" | "OFFER_LIMIT";
    };

function unknownResponse(): ClaimResult {
  return {
    ok: false,
    error: "We couldn’t verify a completed survey yet. Wait a moment and try again.",
    code: "UNKNOWN_RESPONSE",
  };
}

export async function claimByResponseId(responseId: string | null | undefined, claimKey?: string | null): Promise<ClaimResult> {
  const id = typeof responseId === "string" ? responseId.trim() : "";
  if (!id) {
    return { ok: false, error: "response_id is required", code: "MISSING_RESPONSE_ID" };
  }
  if (!/^[\w-]{1,128}$/.test(id) || (claimKey && !/^[\w-]{16,64}$/.test(claimKey))) {
    return unknownResponse();
  }

  let claim = await prisma.redemption.findUnique({
    where: { flashpointResponseId: id },
    include: { campaign: true },
  });
  const requestedCampaign = claimKey
    ? await prisma.campaign.findUnique({ where: { claimKey } })
    : null;
  if (claimKey && (!requestedCampaign || (claim && claim.campaignId !== requestedCampaign.id))) {
    return unknownResponse();
  }
  const demoShop = !claimKey && usesDemoShop() ? await getDemoShop() : null;
  if (demoShop && claim && claim.campaign.shopId !== demoShop.id) return unknownResponse();
  if (!claimKey && !demoShop && (!claim?.verifiedAt || claim.campaign.claimKey)) {
    return unknownResponse();
  }
  if (!claim?.verifiedAt) {
    const campaign = requestedCampaign ?? claim?.campaign ?? (demoShop && await getActiveCampaign(demoShop.id));
    if (!campaign || campaign.status !== "LIVE") return unknownResponse();

    let verified: boolean;
    try {
      const emailPanels = [campaign.emailPanelId, campaign.emailListId].filter(
        (value): value is string => Boolean(value),
      );
      verified = await verifyPublicResponse(campaign.surveyId, id, emailPanels);
    } catch {
      return {
        ok: false,
        error: "Survey verification is temporarily unavailable. Try again shortly.",
        code: "VERIFY_UNAVAILABLE",
      };
    }
    if (!verified) return unknownResponse();

    await ensurePendingRedemption({ campaignId: campaign.id, flashpointResponseId: id });
    claim = await prisma.redemption.findUniqueOrThrow({
      where: { flashpointResponseId: id },
      include: { campaign: true },
    });
    if (claim.campaignId !== campaign.id || !claim.verifiedAt) return unknownResponse();
  }

  let alreadyMinted = Boolean(claim.promoCode);
  if (!claim.promoCode) {
    const promoCode = `SP-${randomBytes(6).toString("hex").toUpperCase()}`;
    // A single SQLite write guards against duplicate mints, even across app processes.
    const changed = await prisma.$executeRaw`
      UPDATE "Redemption"
      SET "promoCode" = ${promoCode}
      WHERE "id" = ${claim.id} AND "promoCode" = '' AND "verifiedAt" IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM "Campaign"
          WHERE "id" = ${claim.campaignId} AND "status" = 'LIVE'
            AND "maxRedemptions" > (
              SELECT COUNT(*) FROM "Redemption"
              WHERE "campaignId" = ${claim.campaignId} AND "promoCode" <> ''
                AND "verifiedAt" IS NOT NULL
            )
        )
    `;
    alreadyMinted = changed === 0;
    claim = await prisma.redemption.findUniqueOrThrow({
      where: { id: claim.id },
      include: { campaign: true },
    });
    if (!claim.promoCode) {
      return { ok: false, error: "This offer has ended or reached its claim limit.", code: "OFFER_LIMIT" };
    }
  }

  return {
    ok: true,
    promoCode: claim.promoCode,
    rewardOfferText: claim.campaign.rewardOfferText,
    alreadyMinted,
    redeemed: claim.redeemed,
    redemptionId: claim.id,
  };
}

/** Record eligibility after verifying a response with Flashpoint. */
export async function ensurePendingRedemption(opts: {
  campaignId: string;
  flashpointResponseId: string;
}): Promise<void> {
  const now = new Date();
  await prisma.redemption.upsert({
    where: { flashpointResponseId: opts.flashpointResponseId },
    create: { ...opts, promoCode: "", verifiedAt: now },
    update: {},
  });
  await prisma.redemption.updateMany({
    where: { ...opts, verifiedAt: null },
    data: { verifiedAt: now },
  });
}

export async function redeemPromoCode(code: string, shopId: string) {
  const claim = await prisma.redemption.findFirst({
    where: { promoCode: code, verifiedAt: { not: null }, campaign: { shopId } },
    select: { id: true },
  });
  if (!claim) return false;

  const result = await prisma.redemption.updateMany({
    where: { id: claim.id, redeemed: false },
    data: { redeemed: true },
  });
  return result.count === 1;
}
