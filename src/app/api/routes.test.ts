import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetResearchRunner,
  setResearchRunner,
} from "@/server/flashpoint/runResearch";
import { GET as getDashboard } from "./dashboard/route";
import pulseFixture from "@/server/flashpoint/__fixtures__/orchestrator-pulse.json";
import { ensurePendingRedemption } from "@/server/claim";
import { upsertLiveCampaign } from "@/server/campaigns";
import { getDemoShop } from "@/server/shops";
import { POST as postWaste, GET as getWaste } from "./waste/route";
import { PATCH as patchWaste, DELETE as deleteWaste } from "./waste/[id]/route";
import { POST as postCopilot } from "./copilot/route";
import { createWasteLog } from "@/server/waste";
import { prisma } from "@/server/db";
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

  it("POST /api/waste creates log; GET lists today and ranges", async () => {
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

    const list = await getWaste(new Request("http://localhost/api/waste"));
    expect(list.status).toBe(200);
    const body = (await list.json()) as { logs: unknown[]; days: number };
    expect(body.days).toBe(1);
    expect(body.logs.length).toBeGreaterThan(0);

    const ranged = await getWaste(new Request("http://localhost/api/waste?days=14"));
    expect(ranged.status).toBe(200);
    expect(((await ranged.json()) as { days: number }).days).toBe(14);

    const bad = await getWaste(new Request("http://localhost/api/waste?days=0"));
    expect(bad.status).toBe(400);
  });

  it("PATCH and DELETE /api/waste/[id] mutate shop-scoped logs", async () => {
    const shop = await getDemoShop();
    const row = await createWasteLog({
      itemName: "Croissant",
      status: "LEFTOVER",
      quantity: 5,
    }, shop.id);

    const patched = await patchWaste(
      new Request(`http://localhost/api/waste/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "SOLD_OUT", quantity: 8 }),
      }),
      { params: Promise.resolve({ id: row.id }) },
    );
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      log: { id: row.id, status: "SOLD_OUT", quantity: 1 },
    });

    const missing = await deleteWaste(
      new Request("http://localhost/api/waste/missing"),
      { params: Promise.resolve({ id: "missing" }) },
    );
    expect(missing.status).toBe(404);

    const deleted = await deleteWaste(
      new Request(`http://localhost/api/waste/${row.id}`),
      { params: Promise.resolve({ id: row.id }) },
    );
    expect(deleted.status).toBe(200);
    expect(await prisma.wasteLog.findUnique({ where: { id: row.id } })).toBeNull();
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

  it("syncs public-link analytics after a pulse survey", async () => {
    setResearchRunner(async () => pulseFixture);
    const result = await postCopilot(jsonRequest("http://localhost/api/copilot", { action: "pulse_survey" }));
    expect(result.status).toBe(200);

    expect((await postSync()).status).toBe(200);
    const dashboard = await (await getDashboard()).json();
    expect(dashboard.metrics).toMatchObject({ qrResponses: 4 });
    expect(dashboard.chart.qr).not.toHaveProperty("responseIds");
  });
});
