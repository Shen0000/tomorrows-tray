import { config as loadEnv } from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { beforeAll, afterAll } from "vitest";
import { execSync } from "node:child_process";
import "@testing-library/jest-dom/vitest";

loadEnv();

const testDbPath = path.resolve(__dirname, "prisma/test.db");
process.env.DATABASE_URL = `file:${testDbPath}`;
process.env.APP_ORIGIN = process.env.APP_ORIGIN ?? "http://localhost:3000";
// Never spend USDC in default vitest runs
process.env.MOCK_FLASHPOINT = process.env.MOCK_FLASHPOINT ?? "1";

beforeAll(() => {
  // Recreate the isolated SQLite file instead of prisma --force-reset
  // (that flag is blocked for AI agents against production DBs).
  for (const p of [testDbPath, `${testDbPath}-journal`, `${testDbPath}-wal`]) {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  execSync("npx prisma db push --skip-generate", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: `file:${testDbPath}` },
  });
  execSync("npx tsx prisma/seed.ts", {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: `file:${testDbPath}` },
  });
});


afterAll(async () => {
  const { prisma } = await import("./src/server/db");
  await prisma.$disconnect();
});

