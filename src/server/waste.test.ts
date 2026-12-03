import { describe, expect, it } from "vitest";
import {
  createWasteLog,
  createWasteLogSchema,
  deleteWasteLog,
  listWasteLogsInRange,
  updateWasteLog,
  WasteLogNotFoundError,
} from "./waste";
import { getDemoShop } from "./shops";
import { prisma } from "./db";

describe("waste validation", () => {
  it("rejects bad status", () => {
    const result = createWasteLogSchema.safeParse({
      itemName: "Croissant",
      status: "STALE",
      quantity: 1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects non-positive qty", () => {
    const result = createWasteLogSchema.safeParse({
      itemName: "Croissant",
      status: "LEFTOVER",
      quantity: 0,
    });
    expect(result.success).toBe(false);
  });

  it("creates a valid waste log and forces sold-out quantity to 1", async () => {
    const log = await createWasteLog({
      itemName: "Croissant",
      status: "SOLD_OUT",
      quantity: 2,
    }, (await getDemoShop()).id);
    expect(log.itemName).toBe("Croissant");
    expect(log.status).toBe("SOLD_OUT");
    expect(log.quantity).toBe(1);
  });
});

describe("waste history and mutations", () => {
  it("lists a multi-day range and updates/deletes within the shop", async () => {
    const shop = await getDemoShop();
    const older = await createWasteLog({
      itemName: "Matcha Latte",
      status: "LEFTOVER",
      quantity: 4,
      timeNoted: new Date(Date.now() - 3 * 86_400_000),
    }, shop.id);
    const today = await createWasteLog({
      itemName: "Croissant",
      status: "LEFTOVER",
      quantity: 2,
    }, shop.id);

    const ranged = await listWasteLogsInRange(shop.id, { days: 14 });
    expect(ranged.some((row) => row.id === older.id)).toBe(true);
    expect(ranged.some((row) => row.id === today.id)).toBe(true);

    const updated = await updateWasteLog(shop.id, older.id, {
      status: "SOLD_OUT",
      quantity: 9,
    });
    expect(updated.status).toBe("SOLD_OUT");
    expect(updated.quantity).toBe(1);

    await deleteWasteLog(shop.id, older.id);
    expect(await prisma.wasteLog.findUnique({ where: { id: older.id } })).toBeNull();
  });

  it("rejects updates and deletes for unknown ids", async () => {
    const shop = await getDemoShop();
    await expect(updateWasteLog(shop.id, "missing_log", { quantity: 2 })).rejects.toBeInstanceOf(WasteLogNotFoundError);
    await expect(deleteWasteLog(shop.id, "missing_log")).rejects.toBeInstanceOf(WasteLogNotFoundError);
  });
});
