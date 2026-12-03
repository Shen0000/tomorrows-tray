import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const columns = {
  Shop: {
    ownerUserId: 'ALTER TABLE "Shop" ADD COLUMN "ownerUserId" TEXT',
    category: 'ALTER TABLE "Shop" ADD COLUMN "category" TEXT',
    timezone: 'ALTER TABLE "Shop" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT \'America/New_York\'',
    syntheticSurveyId: 'ALTER TABLE "Shop" ADD COLUMN "syntheticSurveyId" TEXT',
    mailingEmails: 'ALTER TABLE "Shop" ADD COLUMN "mailingEmails" TEXT',
    actionItemsJson: 'ALTER TABLE "Shop" ADD COLUMN "actionItemsJson" TEXT',
    actionItemsGeneratedAt: 'ALTER TABLE "Shop" ADD COLUMN "actionItemsGeneratedAt" DATETIME',
  },
  Campaign: {
    claimKey: 'ALTER TABLE "Campaign" ADD COLUMN "claimKey" TEXT',
    emailListId: 'ALTER TABLE "Campaign" ADD COLUMN "emailListId" TEXT',
    emailPanelId: 'ALTER TABLE "Campaign" ADD COLUMN "emailPanelId" TEXT',
  },
  Redemption: {
    verifiedAt: 'ALTER TABLE "Redemption" ADD COLUMN "verifiedAt" DATETIME',
  },
  AnalyticsSnapshot: {
    panelId: 'ALTER TABLE "AnalyticsSnapshot" ADD COLUMN "panelId" TEXT',
    shopId: 'ALTER TABLE "AnalyticsSnapshot" ADD COLUMN "shopId" TEXT REFERENCES "Shop"("id") ON DELETE SET NULL ON UPDATE CASCADE',
  },
};

async function upgrade() {
  await prisma.$transaction(async (transaction) => {
    for (const [table, additions] of Object.entries(columns)) {
      // All table names and DDL statements are static allowlists above.
      const existing = await transaction.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${table}")`);
      if (!existing.length) throw new Error(`Missing ${table}. Use npm run db:push for a new database.`);
      const names = new Set(existing.map(({ name }) => name));
      for (const [name, statement] of Object.entries(additions)) {
        if (!names.has(name)) await transaction.$executeRawUnsafe(statement);
      }
    }

    await transaction.$executeRaw`
      CREATE TABLE IF NOT EXISTS "DemoBudget" (
        "id" TEXT NOT NULL PRIMARY KEY, "reservedMicros" INTEGER NOT NULL
      )
    `;
    await transaction.$executeRaw`
      CREATE TABLE IF NOT EXISTS "BusinessDocument" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "shopId" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "kind" TEXT NOT NULL,
        "fileName" TEXT NOT NULL,
        "fileBytes" BLOB NOT NULL,
        "textContent" TEXT NOT NULL,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "BusinessDocument_shopId_fkey"
          FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      )
    `;
    await transaction.$executeRaw`
      CREATE UNIQUE INDEX IF NOT EXISTS "Shop_ownerUserId_key" ON "Shop"("ownerUserId")
    `;
    await transaction.$executeRaw`
      CREATE UNIQUE INDEX IF NOT EXISTS "Campaign_claimKey_key" ON "Campaign"("claimKey")
    `;
    await transaction.$executeRaw`
      CREATE INDEX IF NOT EXISTS "AnalyticsSnapshot_shopId_surveyId_panelId_idx"
        ON "AnalyticsSnapshot"("shopId", "surveyId", "panelId")
    `;
    await transaction.$executeRaw`
      CREATE INDEX IF NOT EXISTS "BusinessDocument_shopId_createdAt_idx"
        ON "BusinessDocument"("shopId", "createdAt")
    `;
  });
}

try {
  await upgrade();
  console.log("Phase 1 database upgrade complete.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Phase 1 database upgrade failed.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
