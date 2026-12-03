import { describe, expect, it } from "vitest";
import { prisma } from "./db";
import { getDemoShop } from "./shops";
import { upsertLiveCampaign } from "./campaigns";
import { claimByResponseId, ensurePendingRedemption } from "./claim";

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
});
