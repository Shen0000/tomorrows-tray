import { config as loadEnv } from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import "@testing-library/jest-dom/vitest";

loadEnv();

const directory = fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()), "shelfpulse-vitest-"));
const testDbPath = path.join(directory, "test.db");
process.env.DATABASE_URL = `file:${testDbPath}`;
process.env.APP_ORIGIN = process.env.APP_ORIGIN ?? "http://localhost:3000";
// Never spend USDC in default vitest runs
process.env.MOCK_FLASHPOINT = "1";
process.env.SHELFPULSE_DEMO_MODE = "1";

beforeAll(() => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: `file:${testDbPath}` },
  });
  execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], {
    stdio: "pipe",
    env: { ...process.env, DATABASE_URL: `file:${testDbPath}` },
  });
});


afterAll(async () => {
  const { prisma } = await import("./src/server/db");
  await prisma.$disconnect();
  fs.rmSync(directory, { recursive: true, force: true });
});

