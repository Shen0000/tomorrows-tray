import { afterEach, describe, expect, it, vi } from "vitest";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { prisma } from "./db";
import { getDemoShop } from "./shops";
import { upsertLiveCampaign } from "./campaigns";
import { syncAnalytics } from "./analyticsSync";
import { FlashpointRestAccessError } from "./flashpoint/surveyData";
import * as surveyData from "./flashpoint/surveyData";
import * as demoBudget from "./flashpoint/demoBudget";

describe("syncAnalytics MCP fallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MOCK_FLASHPOINT;
  });

  it("falls back to tool_survey when Surveys REST rejects the wallet", async () => {
    const previousMock = process.env.MOCK_FLASHPOINT;
    const previousKey = process.env.WALLET_PRIVATE_KEY;
    process.env.MOCK_FLASHPOINT = "0";
    process.env.WALLET_PRIVATE_KEY =
      previousKey && /^0x[a-f0-9]{64}$/i.test(previousKey)
        ? previousKey
        : `0x${"11".repeat(32)}`;

    vi.spyOn(surveyData, "fetchPanelAnalytics").mockRejectedValue(
      new FlashpointRestAccessError(401),
    );
    vi.spyOn(demoBudget, "reserveDemoBudget").mockResolvedValue(undefined);
    vi.spyOn(FlashpointMCPClient.prototype, "callTool").mockResolvedValue({
      content: JSON.stringify({
        survey_id: "surv_mcp_sync_001",
        panel_id: "open",
        complete: 3,
        frequencies: [
          {
            question_id: "Q1",
            text: "Would you buy a late-day deal?",
            total_responses: 3,
            distribution: [
              { value: "Yes", count: 2 },
              { value: "No", count: 1 },
            ],
          },
        ],
      }),
      isError: false,
      chargedUsdc: 0.5,
    });

    try {
      const shop = await getDemoShop();
      await upsertLiveCampaign({
        shopId: shop.id,
        surveyId: "surv_mcp_sync_001",
        publicLinkUrl: "https://flashpointopinions.com/surv_mcp_sync_001",
      });

      const result = await syncAnalytics(shop);
      expect(result).toMatchObject({
        ok: true,
        path: "mcp",
        spentUsdc: 0.5,
        surveyId: "surv_mcp_sync_001",
      });

      const snap = await prisma.analyticsSnapshot.findFirst({
        where: { shopId: shop.id, surveyId: "surv_mcp_sync_001", sourceType: "QR_REAL" },
        orderBy: { syncedAt: "desc" },
      });
      expect(snap).toBeTruthy();
      expect(snap?.rawJson).toContain("Would you buy a late-day deal?");
    } finally {
      process.env.MOCK_FLASHPOINT = previousMock;
      process.env.WALLET_PRIVATE_KEY = previousKey;
    }
  });
});
