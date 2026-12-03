import { describe, expect, it } from "vitest";
import { createWasteLog, createWasteLogSchema } from "./waste";
import { getDemoShop } from "./shops";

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

  it("creates a valid waste log", async () => {
    const log = await createWasteLog({
      itemName: "Croissant",
      status: "SOLD_OUT",
      quantity: 2,
    }, (await getDemoShop()).id);
    expect(log.itemName).toBe("Croissant");
    expect(log.status).toBe("SOLD_OUT");
    expect(log.quantity).toBe(2);
  });
});
