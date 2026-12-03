import { prisma, saveSurveyTransaction } from "./db";

export type UpsertLiveCampaignInput = {
  shopId: string;
  surveyId: string;
  publicLinkUrl: string;
  rewardOfferText?: string;
  maxRedemptions?: number;
  conversationId?: string | null;
  claimKey?: string;
  /** Defaults to LIVE. Use DRAFT when publish confirm did not finish. */
  status?: "DRAFT" | "LIVE" | "CLOSED";
};

const DEFAULT_REWARD =
  "20% off any pastry after 4:00 PM — show this code at the counter";

export async function upsertLiveCampaign(input: UpsertLiveCampaignInput) {
  const rewardOfferText = input.rewardOfferText ?? DEFAULT_REWARD;
  const maxRedemptions = input.maxRedemptions ?? 25;
  const status = input.status ?? "LIVE";

  return saveSurveyTransaction(async (transaction) => {
    const researchJob = await transaction.researchJob.findFirst({
      where: { surveyId: input.surveyId, maxBudgetUsdc: { gt: 0 } },
      select: { id: true },
    });
    if (researchJob) throw new Error("Flashpoint returned a survey already linked to open research.");

    const existing = await transaction.campaign.findFirst({
      where: { surveyId: input.surveyId },
    });
    if (existing && existing.shopId !== input.shopId) {
      throw new Error("Flashpoint returned a survey already linked to another shop.");
    }
    if (existing?.claimKey && input.claimKey && existing.claimKey !== input.claimKey) {
      throw new Error("Flashpoint returned an existing survey when creating a new pulse.");
    }

    if (status === "LIVE") {
      await transaction.campaign.updateMany({
        where: { shopId: input.shopId, status: "LIVE", surveyId: { not: input.surveyId } },
        data: { status: "CLOSED" },
      });
      await transaction.shop.update({
        where: { id: input.shopId },
        data: { activeSurveyId: input.surveyId },
      });
    }
    const data = {
      publicLinkUrl: input.publicLinkUrl,
      rewardOfferText,
      maxRedemptions,
      conversationId: input.conversationId ?? existing?.conversationId ?? null,
      claimKey: input.claimKey ?? existing?.claimKey,
      status,
    };
    return existing
      ? transaction.campaign.update({ where: { id: existing.id }, data })
      : transaction.campaign.create({
          data: { ...data, shopId: input.shopId, surveyId: input.surveyId },
        });
  });
}

export async function getActiveCampaign(shopId: string) {
  return prisma.campaign.findFirst({
    where: { shopId, status: "LIVE" },
    orderBy: { createdAt: "desc" },
  });
}

export async function listCampaigns(shopId: string) {
  return prisma.campaign.findMany({
    where: { shopId },
    orderBy: { createdAt: "desc" },
  });
}
