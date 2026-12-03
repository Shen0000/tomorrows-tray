import { prisma } from "./db";
import { getDemoShop } from "./shops";

export type UpsertLiveCampaignInput = {
  shopId: string;
  surveyId: string;
  publicLinkUrl: string;
  rewardOfferText?: string;
  maxRedemptions?: number;
  conversationId?: string | null;
  /** Defaults to LIVE. Use DRAFT when publish confirm did not finish. */
  status?: "DRAFT" | "LIVE" | "CLOSED";
};

const DEFAULT_REWARD =
  "20% off any pastry after 4:00 PM — show this code at the counter";

export async function upsertLiveCampaign(input: UpsertLiveCampaignInput) {
  const rewardOfferText = input.rewardOfferText ?? DEFAULT_REWARD;
  const maxRedemptions = input.maxRedemptions ?? 25;
  const status = input.status ?? "LIVE";

  const existing = await prisma.campaign.findFirst({
    where: { shopId: input.shopId, surveyId: input.surveyId },
  });

  if (existing) {
    return prisma.campaign.update({
      where: { id: existing.id },
      data: {
        publicLinkUrl: input.publicLinkUrl,
        rewardOfferText,
        maxRedemptions,
        conversationId: input.conversationId ?? existing.conversationId,
        status,
      },
    });
  }

  if (status === "LIVE") {
    await prisma.campaign.updateMany({
      where: { shopId: input.shopId, status: "LIVE" },
      data: { status: "CLOSED" },
    });
  }

  return prisma.campaign.create({
    data: {
      shopId: input.shopId,
      surveyId: input.surveyId,
      publicLinkUrl: input.publicLinkUrl,
      rewardOfferText,
      maxRedemptions,
      conversationId: input.conversationId ?? null,
      status,
    },
  });
}

export async function getActiveCampaign(shopId?: string) {
  const shop = shopId
    ? { id: shopId }
    : await getDemoShop();

  return prisma.campaign.findFirst({
    where: { shopId: shop.id, status: "LIVE" },
    orderBy: { createdAt: "desc" },
  });
}

export async function listCampaigns(shopId?: string) {
  const shop = shopId ? { id: shopId } : await getDemoShop();
  return prisma.campaign.findMany({
    where: { shopId: shop.id },
    orderBy: { createdAt: "desc" },
  });
}
