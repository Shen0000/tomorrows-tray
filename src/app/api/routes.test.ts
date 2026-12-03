import { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetResearchRunner,
  setResearchRunner,
} from "@/server/flashpoint/runResearch";
import { GET as getDashboard } from "./dashboard/route";
import pulseFixture from "@/server/flashpoint/__fixtures__/orchestrator-pulse.json";
import { POST as postWaste, GET as getWaste } from "./waste/route";
import { PATCH as patchWaste, DELETE as deleteWaste } from "./waste/[id]/route";
import { POST as postCopilot } from "./copilot/route";
import { createWasteLog } from "@/server/waste";
import { prisma } from "@/server/db";
import { getDemoShop } from "@/server/shops";
import { GET as getCampaigns } from "./campaigns/route";
import { POST as postClaim, GET as getClaim } from "./claim/route";
import { POST as postSurveysSync } from "./surveys/sync/route";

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
    setResearchRunner(async ({ onStepLog }) => {
      onStepLog?.({
        step: 1,
        kind: "tool_result",
        toolName: "tool_survey",
        chargedUsdc: 0.5,
        isError: false,
        conversationId: "private-conversation",
        toolInput: { brief: "Private research notes" },
        textPreview: "Raw provider output",
      });
      return pulseFixture;
    });

    const res = await postCopilot(
      jsonRequest("http://localhost/api/copilot", {
        action: "pulse_survey",
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, surveyId: "surv_pulse_demo_001" });
    expect(body.flashpointCalls).toEqual([{ step: 1, chargedUsdc: 0.5, isError: false }]);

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

  it.each([
    { label: "recovers after one transaction start timeout", failures: 1, status: 200, attempts: 2 },
    { label: "reports spend if the retry also times out", failures: 2, status: 503, attempts: 2 },
    { label: "does not retry a transaction that already started", failures: 0, status: 503, attempts: 1 },
  ])("POST /api/copilot $label without rerunning paid research", async ({ failures, status, attempts }) => {
    const surveyId = `surv_transaction_test_${failures}`;
    const runner = vi.fn(async () => ({
      output: `The survey is now live. survey_id: ${surveyId} Public link: https://flashpoint.ai/s/${surveyId}`,
      spentUsdc: 1.5,
      budgetUsdc: 2.5,
      stepsUsed: 3,
    }));
    setResearchRunner(runner);

    const originalTransaction = prisma.$transaction;
    const transaction = vi.fn(originalTransaction);
    const error = new Prisma.PrismaClientKnownRequestError(
      failures ? "Unable to start a transaction in the given time." : "Transaction already closed.",
      { code: "P2028", clientVersion: Prisma.prismaVersion.client },
    );
    for (let attempt = 0; attempt < Math.max(1, failures); attempt++) {
      transaction.mockRejectedValueOnce(error);
    }

    Object.assign(prisma, { $transaction: transaction });
    let response: Response;
    try {
      response = await postCopilot(jsonRequest("http://localhost/api/copilot", { action: "pulse_survey" }));
    } finally {
      prisma.$transaction = originalTransaction;
    }
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body).toMatchObject({ ok: status === 200, spentUsdc: 1.5, budgetUsdc: 2.5 });
    expect(runner).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(attempts);
    if (status === 200) {
      expect(body.surveyId).toBe(surveyId);
      expect(await prisma.campaign.findFirst({ where: { surveyId } })).toMatchObject({ status: "LIVE" });
    } else {
      expect(body.code).toBe("SURVEY_SAVE_FAILED");
      expect(body.message).toContain("Check the existing survey in Flashpoint");
    }
  });

  it("claim and redeem routes are retired", async () => {
    const unknown = await getClaim();
    expect(unknown.status).toBe(410);
    const body = (await unknown.json()) as { code: string };
    expect(body.code).toBe("PROMOS_DISABLED");

    const posted = await postClaim();
    expect(posted.status).toBe(410);
  });

  it("syncs public-link analytics after a pulse survey via surveys sync", async () => {
    setResearchRunner(async () => pulseFixture);
    const result = await postCopilot(jsonRequest("http://localhost/api/copilot", { action: "pulse_survey" }));
    expect(result.status).toBe(200);

    expect((await postSurveysSync()).status).toBe(200);
    const dashboard = await (await getDashboard()).json();
    expect(dashboard.metrics).toMatchObject({ qrResponses: 4 });
    expect(dashboard.chart.qr).not.toHaveProperty("responseIds");
  });
});
