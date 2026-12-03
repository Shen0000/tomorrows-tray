import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetResearchRunner,
  setResearchRunner,
} from "@/server/flashpoint/runResearch";
import baselineFixture from "@/server/flashpoint/__fixtures__/orchestrator-baseline.json";
import { GET as getDashboard } from "./dashboard/route";
import pulseFixture from "@/server/flashpoint/__fixtures__/orchestrator-pulse.json";
import { ensurePendingRedemption } from "@/server/claim";
import { upsertLiveCampaign } from "@/server/campaigns";
import { getDemoShop } from "@/server/shops";
import { POST as postWaste, GET as getWaste } from "./waste/route";
import { POST as postCopilot } from "./copilot/route";
import { GET as getCampaigns } from "./campaigns/route";
import { POST as postClaim, GET as getClaim } from "./claim/route";
import { POST as postSync } from "./analytics/sync/route";

function jsonRequest(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("API route handlers", () => {
  beforeEach(() => {
    setResearchRunner(async () => pulseFixture);
  });

  afterEach(() => {
    resetResearchRunner();
  });

  it("POST /api/waste creates log; GET lists today", async () => {
    const res = await postWaste(
      jsonRequest("http://localhost/api/waste", {
        itemName: "Matcha Latte",
        status: "LEFTOVER",
        quantity: 3,
      }),
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as { log: { itemName: string } };
    expect(created.log.itemName).toBe("Matcha Latte");

    const list = await getWaste();
    expect(list.status).toBe(200);
    const body = (await list.json()) as { logs: unknown[] };
    expect(body.logs.length).toBeGreaterThan(0);
  });

  it("POST /api/waste rejects invalid body", async () => {
    const res = await postWaste(
      jsonRequest("http://localhost/api/waste", {
        itemName: "X",
        status: "NOPE",
        quantity: 1,
      }),
    );
    expect(res.status).toBe(400);
  });

  it("POST /api/copilot pulse_survey persists campaign", async () => {
    const res = await postCopilot(
      jsonRequest("http://localhost/api/copilot", {
        action: "pulse_survey",
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; surveyId: string };
    expect(body.ok).toBe(true);
    expect(body.surveyId).toBe("surv_pulse_demo_001");

    const campaigns = await getCampaigns();
    const cBody = (await campaigns.json()) as {
      active: { surveyId: string } | null;
    };
    expect(cBody.active?.surveyId).toBe("surv_pulse_demo_001");
  });

  it("POST /api/copilot returns 402 on budget exceeded", async () => {
    setResearchRunner(async () => {
      throw new Error("budget_exceeded");
    });
    const res = await postCopilot(
      jsonRequest("http://localhost/api/copilot", {
        action: "pulse_survey",
      }),
    );
    expect(res.status).toBe(402);
  });

  it("claim rejects unknown then mints synced response", async () => {
    const unknown = await getClaim(
      new Request("http://localhost/api/claim?response_id=resp_nope"),
    );
    expect(unknown.status).toBe(404);

    const shop = await getDemoShop();
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: `surv_api_${Date.now()}`,
      publicLinkUrl: "https://example.com/s/x",
    });
    const responseId = `resp_api_${Date.now()}`;
    await ensurePendingRedemption({
      campaignId: campaign.id,
      flashpointResponseId: responseId,
    });

    const minted = await postClaim(
      jsonRequest("http://localhost/api/claim", {
        response_id: responseId,
      }),
    );
    expect(minted.status).toBe(200);
    const body = (await minted.json()) as { ok: boolean; promoCode: string };
    expect(body.ok).toBe(true);
    expect(body.promoCode).toMatch(/^SP-/);
  });

  it("syncs public responses and the configured synthetic panel independently", async () => {
    setResearchRunner(async (options) => options.action === "baseline" ? baselineFixture : pulseFixture);
    for (const action of ["pulse_survey", "neighborhood_baseline"]) {
      const result = await postCopilot(jsonRequest("http://localhost/api/copilot", { action }));
      expect(result.status).toBe(200);
    }

    expect((await postSync()).status).toBe(200);
    const dashboard = await (await getDashboard()).json();
    expect(dashboard.metrics).toMatchObject({ qrResponses: 4, syntheticCompletes: 30 });
    expect(dashboard.chart.qr).not.toHaveProperty("responseIds");
  });
});
