import { Prisma, PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
const pooledPostgresUrl = /^postgres(?:ql)?:\/\//.test(process.env.DATABASE_URL ?? "")
  ? process.env.DATABASE_URL_POOLED
  : undefined;

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasourceUrl: pooledPostgresUrl || undefined,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export async function saveSurveyTransaction<T>(write: (transaction: Prisma.TransactionClient) => Promise<T>) {
  const options = { maxWait: 8_000 };
  try {
    return await prisma.$transaction(write, options);
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2028" ||
        !error.message.includes("Unable to start a transaction in the given time")) throw error;
    // Prisma never started the transaction. Only retry the database write.
    return prisma.$transaction(write, options);
  }
}
