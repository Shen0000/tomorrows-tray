import { describe, expect, it } from "vitest";
import { planResearch, runLocalResearch, selectFocus } from "./plan";

describe("local research planning", () => {
  it("recognizes plural menu mentions and reports times in the shop's zone", () => {
    const now = new Date("2026-01-04T22:00:00Z");
    const plan = planResearch({
      prompt: "When should we prep more chocolate chip cookies?",
      shop: { name: "Bakery", menuItems: ["Chocolate Chip Cookie", "Croissant"], timezone: "America/New_York" },
      now,
      wasteRows: [
        { itemName: "Chocolate Chip Cookie", status: "SOLD_OUT", quantity: 30, timeNoted: now },
        { itemName: "Croissant", status: "LEFTOVER", quantity: 3, timeNoted: now },
      ],
      qr: null,
      synthetic: null,
      documents: [],
    });
    expect(plan.focus).toBe("timing");
    expect(plan.items).toEqual(["Chocolate Chip Cookie"]);
    const result = runLocalResearch(plan);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].text).toContain("17:00 hour");
    expect(result.findings[0].text).toContain("1 sellout log");
    expect(result.findings[0].text).not.toContain("30");
  });

  it("chooses a focus from the specific shop question", () => {
    expect(selectFocus("Why isn't matcha selling after 2pm?")).toBe("timing");
    expect(selectFocus("How should we clear pastry leftovers?")).toBe("surplus");
    expect(selectFocus("Which menu items are popular?")).toBe("menu");
    expect(selectFocus("What should we learn next?")).toBe("general");
  });
});
