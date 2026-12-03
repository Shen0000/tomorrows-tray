-- CreateTable
CREATE TABLE "Shop" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT,
    "name" TEXT NOT NULL,
    "zipCode" TEXT NOT NULL,
    "category" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'America/New_York',
    "menuItems" TEXT NOT NULL,
    "activeSurveyId" TEXT,
    "syntheticPanelId" TEXT,
    "syntheticSurveyId" TEXT,
    "mailingEmails" TEXT,
    "actionItemsJson" TEXT,
    "actionItemsGeneratedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WasteLog" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "timeNoted" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WasteLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "publicLinkUrl" TEXT NOT NULL,
    "rewardOfferText" TEXT NOT NULL,
    "maxRedemptions" INTEGER NOT NULL,
    "conversationId" TEXT,
    "claimKey" TEXT,
    "emailListId" TEXT,
    "emailPanelId" TEXT,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Redemption" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "flashpointResponseId" TEXT NOT NULL,
    "promoCode" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "redeemed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Redemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsSnapshot" (
    "shopId" TEXT,
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "rawJson" TEXT NOT NULL,
    "panelId" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoBudget" (
    "id" TEXT NOT NULL,
    "reservedMicros" INTEGER NOT NULL,

    CONSTRAINT "DemoBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessDocument" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileBytes" BYTEA NOT NULL,
    "textContent" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchJob" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "surveyId" TEXT,
    "planJson" TEXT NOT NULL,
    "maxBudgetUsdc" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "spentUsdc" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "resultSummary" TEXT,
    "resultJson" TEXT,
    "flashpointJson" TEXT,
    "approvedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Shop_ownerUserId_key" ON "Shop"("ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_claimKey_key" ON "Campaign"("claimKey");

-- CreateIndex
CREATE UNIQUE INDEX "Redemption_flashpointResponseId_key" ON "Redemption"("flashpointResponseId");

-- CreateIndex
CREATE INDEX "AnalyticsSnapshot_shopId_surveyId_panelId_idx" ON "AnalyticsSnapshot"("shopId", "surveyId", "panelId");

-- CreateIndex
CREATE INDEX "BusinessDocument_shopId_createdAt_idx" ON "BusinessDocument"("shopId", "createdAt");

-- CreateIndex
CREATE INDEX "ResearchJob_shopId_createdAt_id_idx" ON "ResearchJob"("shopId", "createdAt", "id");

-- AddForeignKey
ALTER TABLE "WasteLog" ADD CONSTRAINT "WasteLog_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Redemption" ADD CONSTRAINT "Redemption_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnalyticsSnapshot" ADD CONSTRAINT "AnalyticsSnapshot_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessDocument" ADD CONSTRAINT "BusinessDocument_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchJob" ADD CONSTRAINT "ResearchJob_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
