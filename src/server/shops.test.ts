import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { getDemoShop, DEMO_SHOP_NAME } from "./shops";
import { prisma } from "./db";

describe("seed idempotency", () => {
  it("keeps a single demo shop across reseeds", async () => {
    const before = await prisma.shop.count({
      where: { name: DEMO_SHOP_NAME },
    });
    expect(before).toBeGreaterThanOrEqual(1);

    execFileSync(process.execPath, ["--import", "tsx", "prisma/seed.ts"], {
      stdio: "pipe",
      env: process.env,
    });

    const after = await prisma.shop.count({
      where: { name: DEMO_SHOP_NAME },
    });
    expect(after).toBe(before);

    const shop = await getDemoShop();
    expect(shop.name).toBe(DEMO_SHOP_NAME);
    expect(shop.zipCode).toBe("01002");
    expect(shop.menuItems.length).toBeGreaterThan(0);
  });
});
