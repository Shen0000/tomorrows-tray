import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(realpathSync(tmpdir()), "shelfpulse-e2e-"));
const port = "3173";
const env = {
  ...process.env,
  DATABASE_URL: `file:${join(directory, "e2e.db")}`,
  APP_ORIGIN: `http://127.0.0.1:${port}`,
  MOCK_FLASHPOINT: "1",
  SHELFPULSE_DEMO_MODE: "1",
};

process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
for (const args of [
  ["node_modules/prisma/build/index.js", "generate"],
  ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"],
  ["--import", "tsx", "prisma/seed.ts"],
]) {
  const result = spawnSync(process.execPath, args, { env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const server = spawn(process.execPath, [
  "node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", port,
], { env, stdio: "inherit" });

server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.kill(signal));
}
