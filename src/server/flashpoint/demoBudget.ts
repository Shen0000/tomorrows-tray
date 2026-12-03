import { prisma } from "../db";

export async function reserveDemoBudget(maxBudgetUsdc: number) {
  const limit = Number(process.env.DEMO_MAX_USDC ?? "10");
  const limitMicros = Math.floor(limit * 1_000_000);
  const requested = Math.ceil(maxBudgetUsdc * 1_000_000);
  if (!Number.isSafeInteger(limitMicros) || limitMicros < requested || limitMicros > 2_147_483_647) {
    throw new Error("Demo budget exceeded or DEMO_MAX_USDC is invalid.");
  }

  // Keep the reservation if delivery or settlement was ambiguous.
  const reserved = await prisma.$executeRaw`
    INSERT INTO "DemoBudget" ("id", "reservedMicros") VALUES ('flashpoint', ${requested})
    ON CONFLICT ("id") DO UPDATE
    SET "reservedMicros" = "DemoBudget"."reservedMicros" + excluded."reservedMicros"
    WHERE "DemoBudget"."reservedMicros" <= ${limitMicros - requested}
  `;
  if (reserved !== 1) throw new Error("Demo budget exceeded.");
}
