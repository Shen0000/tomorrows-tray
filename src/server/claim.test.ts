import { describe, expect, it } from "vitest";
import { prisma } from "./db";
import { getDemoShop } from "./shops";
import { upsertLiveCampaign } from "./campaigns";
import { claimByResponseId, ensurePendingRedemption, redeemPromoCode } from "./claim";
import { MOCK_RESPONSE_ID, MOCK_SURVEY_ID } from "./flashpoint/surveyData";

describe("claim rules", () => {
  it("rejects unknown response_id", async () => {
    const result = await claimByResponseId("resp_unknown_zzz");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("UNKNOWN_RESPONSE");
  });

  it("mints once and returns same code on second call", async () => {
    const shop = await getDemoShop();
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: `surv_claim_${Date.now()}`,
      publicLinkUrl: "https://app.flashpoint.ai/s/claim-test",
    });

    const responseId = `resp_claim_${Date.now()}`;
    await ensurePendingRedemption({
      campaignId: campaign.id,
      flashpointResponseId: responseId,
    });

    const first = await claimByResponseId(responseId);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.promoCode).toMatch(/^SP-/);
    expect(first.alreadyMinted).toBe(false);

    const second = await claimByResponseId(responseId);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.promoCode).toBe(first.promoCode);
    expect(second.alreadyMinted).toBe(true);

    const count = await prisma.redemption.count({
      where: { flashpointResponseId: responseId },
    });
    expect(count).toBe(1);
  });
  it("verifies on first claim and returns one code to concurrent requests", async () => {
    const shop = await getDemoShop();
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: MOCK_SURVEY_ID,
      publicLinkUrl: "https://app.flashpoint.ai/s/test",
      maxRedemptions: 1,
    });

    const claims = await Promise.all([
      claimByResponseId(MOCK_RESPONSE_ID),
      claimByResponseId(MOCK_RESPONSE_ID),
      claimByResponseId(MOCK_RESPONSE_ID),
    ]);
    const codes = claims.flatMap((claim) => claim.ok ? [claim.promoCode] : []);
    expect(codes).toHaveLength(3);
    expect(new Set(codes).size).toBe(1);
    expect((await Promise.all(codes.map((code) => redeemPromoCode(code, shop.id)))).filter(Boolean)).toHaveLength(1);

    const secondResponseId = "resp_second_verified";
    await ensurePendingRedemption({ campaignId: campaign.id, flashpointResponseId: secondResponseId });
    expect(await claimByResponseId(secondResponseId)).toMatchObject({ ok: false, code: "OFFER_LIMIT" });
  });

  it("re-verifies legacy rows before returning a promo", async () => {
    const shop = await getDemoShop();
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: MOCK_SURVEY_ID,
      publicLinkUrl: "https://app.flashpoint.ai/s/test",
    });
    const responseId = "resp_old_unverified";
    await prisma.redemption.create({
      data: { campaignId: campaign.id, flashpointResponseId: responseId, promoCode: "SP-ABCDEF" },
    });
    expect(await claimByResponseId(responseId)).toMatchObject({ ok: false, code: "UNKNOWN_RESPONSE" });
  });

});
