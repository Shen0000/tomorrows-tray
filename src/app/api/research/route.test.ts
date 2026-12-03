import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { POST as approve } from "./[id]/approve/route";
import { POST as sync } from "./[id]/sync/route";
import { POST as recover } from "./[id]/recover/route";
import { FlashpointMCPClient } from "@/lib/flashpointClient";
import { FLASHPOINT_SURVEY_BUDGET_USDC } from "@/lib/researchTypes";
import { POST as copilot } from "../copilot/route";
import { POST as uploadDocument } from "../documents/route";
import { upsertAnalyticsSnapshot } from "@/server/analytics";
import { upsertLiveCampaign } from "@/server/campaigns";
import { prisma } from "@/server/db";
import { saveOwnedShop } from "@/server/shops";
import { createWasteLog } from "@/server/waste";

const { clerkAuth } = vi.hoisted(() => ({ clerkAuth: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: clerkAuth }));

const profile = {
  name: "North Bakery",
  zipCode: "10001",
  timezone: "America/New_York",
  category: "Bakery",
  menuItems: ["Croissant", "Matcha Latte"],
};

function request(body: unknown, path = "/api/research") {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function history(cursor?: string) {
  const url = new URL("http://localhost/api/research");
  if (cursor) url.searchParams.set("cursor", cursor);
  return GET(new Request(url));
}

function run(id: string) {
  return approve(request({}, `/api/research/${id}/approve`), { params: Promise.resolve({ id }) });
}

async function plan(prompt = "Why do we sell out of croissants?") {
  const response = await POST(request({ prompt, maxBudgetUsdc: 0 }));
  expect(response.status).toBe(201);
  return (await response.json()).job;
}

describe("Phase 2 open research", () => {
  const externalFetch = vi.fn(async () => { throw new Error("Tests forbid external calls."); });

  function signIn(userId: string | null) {
    clerkAuth.mockResolvedValue({ userId });
  }

  beforeEach(() => {
    vi.stubEnv("MOCK_FLASHPOINT", "0");
    vi.stubEnv("SHELFPULSE_DEMO_MODE", "0");
    vi.stubEnv("SHELFPULSE_ENABLE_PAID_RESEARCH", "0");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_fixture");
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_fixture");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-research");
    vi.stubEnv("WALLET_PRIVATE_KEY", `0x${"1".repeat(64)}`);
    vi.stubGlobal("fetch", externalFetch);
    signIn(null);
  });

  afterEach(() => {
    expect(externalFetch).not.toHaveBeenCalled();
    externalFetch.mockClear();
    clerkAuth.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("enforces sign-in, onboarding, and a zero-cost quote", async () => {
    expect((await history()).status).toBe(401);
    expect((await POST(request({ prompt: "What is selling?" }))).status).toBe(401);
    expect((await run("missing")).status).toBe(401);

    signIn("research_validation");
    expect((await POST(request({ prompt: "What is selling?" }))).status).toBe(404);
    await saveOwnedShop("research_validation", profile);

    for (const input of [
      { prompt: "" },
      { prompt: "a".repeat(1201) },
      { prompt: "What is selling?", maxBudgetUsdc: 0.01 },
      { prompt: "What is selling?", maxBudgetUsdc: -1 },
      { prompt: "What is selling?", maxBudgetUsdc: "0" },
      { prompt: "What is selling?", shopId: "another_shop" },
    ]) {
      expect((await POST(request(input))).status).toBe(400);
    }
    expect(await prisma.researchJob.count()).toBe(0);
    expect((await run("missing")).status).toBe(404);
  });

  it("keeps an evidence-backed plan pending, runs once on approval, and keeps history", async () => {
    const shop = await saveOwnedShop("research_owner", profile);
    signIn("research_owner");
    const campaign = await upsertLiveCampaign({
      shopId: shop.id,
      surveyId: "existing_research_survey",
      publicLinkUrl: "https://flashpoint.ai/s/existing",
    });
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { emailListId: "el_existing_panel", emailPanelId: "el_existing_panel" },
    });
    for (const [sourceType, panelId, sample] of [
      ["QR_REAL", "open", 5],
      ["EMAIL_LIST", "el_existing_panel", 25],
    ] as const) {
      await upsertAnalyticsSnapshot({
        shopId: shop.id,
        surveyId: campaign.surveyId,
        sourceType,
        panelId,
        rawJson: JSON.stringify({
          totalResponses: sample,
          questions: [{
            questionId: "Q1",
            question: "What do you do when a croissant sells out?",
            totalResponses: sample,
            buckets: [{ label: "Leave", count: 3 }],
          }],
        }),
      });
    }
    await createWasteLog({ itemName: "Croissant", status: "SOLD_OUT", quantity: 10 }, shop.id);
    await createWasteLog({ itemName: "Matcha Latte", status: "LEFTOVER", quantity: 6 }, shop.id);
    await createWasteLog({
      itemName: "Croissant",
      status: "SOLD_OUT",
      quantity: 1,
      timeNoted: new Date(Date.now() - 8 * 86_400_000),
    }, shop.id);

    const form = new FormData();
    form.set("title", "Counter SOP");
    form.set("kind", "SOP");
    form.set("file", new File(["Croissant backups go out at 2 pm.\npassword=secret-value"], "ops.txt"));
    expect((await uploadDocument(new Request("http://localhost/api/documents", { method: "POST", body: form }))).status).toBe(201);

    const job = await plan("What should we do when we sell out of Croissant?");
    expect(job).toMatchObject({
      status: "AWAITING_APPROVAL", maxBudgetUsdc: 0, spentUsdc: 0, approvedAt: null, result: null,
      plan: { focus: "availability", items: ["Croissant"], sources: { wasteEvents: 1, qrResponses: 5, emailCompletes: 25, sopExcerpts: 1 } },
    });
    expect(job.plan).not.toHaveProperty("evidence");

    await createWasteLog({ itemName: "Croissant", status: "SOLD_OUT", quantity: 2 }, shop.id);
    const responses = await Promise.all([run(job.id), run(job.id)]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const [{ job: done }, { job: repeated }] = await Promise.all(responses.map((response) => response.json()));
    expect(repeated).toEqual(done);
    expect(done).toMatchObject({ status: "DONE", maxBudgetUsdc: 0, spentUsdc: 0 });
    expect(done.approvedAt).toBeTruthy();
    expect(done.finishedAt).toBeTruthy();
    expect(done.result.findings).toEqual(expect.arrayContaining([
      { source: "Waste logs", text: expect.stringContaining("Croissant: 1 sellout log") },
      { source: "Customer QR", text: expect.stringContaining("3 of 5") },
      { source: "Email list", text: expect.stringContaining("3 of 25") },
      { source: "Shop document · Counter SOP", text: "Croissant backups go out at 2 pm." },
    ]));
    expect(JSON.stringify(done.result)).not.toMatch(/secret-value|Matcha Latte/);
    expect((await (await history()).json()).jobs).toContainEqual(done);
  });

  it("scopes approval and all history pages to the authenticated shop", async () => {
    const shop = await saveOwnedShop("research_a", profile);
    signIn("research_a");
    const first = await plan();
    const record = await prisma.researchJob.findUniqueOrThrow({ where: { id: first.id } });
    await prisma.researchJob.createMany({
      data: Array.from({ length: 10 }, (_, index) => ({
        id: `researchhistory${String(index).padStart(2, "0")}`,
        createdAt: record.createdAt,
        shopId: shop.id,
        prompt: "Another shop question",
        status: "AWAITING_APPROVAL",
        planJson: record.planJson,
      })),
    });
    const page = await (await history()).json();
    expect(page.jobs).toHaveLength(10);
    expect(page.nextCursor).toBeTruthy();
    const last = await (await history(page.nextCursor)).json();
    expect(last.jobs).toHaveLength(1);
    expect(last.nextCursor).toBeNull();
    expect(new Set([...page.jobs, ...last.jobs].map(({ id }) => id)).size).toBe(11);

    await saveOwnedShop("research_b", { ...profile, name: "South Bakery" });
    signIn("research_b");
    expect((await (await history()).json()).jobs).toEqual([]);
    expect((await history(page.nextCursor)).status).toBe(404);
    expect((await run(first.id)).status).toBe(404);
    expect((await prisma.researchJob.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("AWAITING_APPROVAL");
  });

  it("reports evidence gaps and records a failed run without spending", async () => {
    await saveOwnedShop("research_empty", profile);
    signIn("research_empty");
    const empty = await plan();
    const result = (await (await run(empty.id)).json()).job;
    expect(result.result.summary).toContain("too little matching");
    expect(result.result.findings).toEqual([]);
    expect(result.result.surveyQuestions).toHaveLength(3);

    const broken = await plan();
    await prisma.researchJob.update({ where: { id: broken.id }, data: { planJson: "not valid JSON" } });
    const failure = await run(broken.id);
    expect(failure.status).toBe(409);
    expect((await failure.json()).job).toMatchObject({ status: "FAILED", spentUsdc: 0, result: null });
    expect((await run(broken.id)).status).toBe(409);
  });

  it("honors the paid-research opt-out for pulse surveys", async () => {
    await saveOwnedShop("research_no_charges", profile);
    signIn("research_no_charges");
    const blocked = await copilot(request({ action: "pulse_survey" }, "/api/copilot"));
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ code: "PAID_RESEARCH_DISABLED", spentUsdc: 0 });
    expect(await prisma.demoBudget.count()).toBe(0);
  });
  it("quotes Flashpoint without calling it, then publishes once and syncs only public-link results", async () => {
    vi.stubEnv("SHELFPULSE_ENABLE_PAID_RESEARCH", "");
    const shop = await saveOwnedShop("paid_research_owner", profile);
    signIn("paid_research_owner");
    const existing = await upsertLiveCampaign({
      shopId: shop.id, surveyId: "existing_store_promo", publicLinkUrl: "https://flashpoint.ai/s/existing_store_promo",
    });
    const payload = {
      survey_id: "new_paid_survey",
      conversation_id: "publish_conversation",
      public_url: "https://flashpoint.ai/s/new_paid_survey",
    };
    let notifyStarted!: () => void;
    let releaseProvider!: () => void;
    const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
    const proceed = new Promise<void>((resolve) => { releaseProvider = resolve; });
    const callTool = vi.spyOn(FlashpointMCPClient.prototype, "callTool")
      .mockImplementationOnce(async () => {
        notifyStarted();
        await proceed;
        return {
          content: JSON.stringify({ ...payload, message: "Ready to publish. Please confirm to proceed." }),
          conversationId: payload.conversation_id, chargedUsdc: 0.5, isError: false,
        };
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({ ...payload, message: "Published." }),
        conversationId: payload.conversation_id, chargedUsdc: 0.5, isError: false,
      });
    let reads = 0;
    const restGet = vi.spyOn(FlashpointMCPClient.prototype, "restGet").mockImplementation(async (path) => ({
      status: 200,
      ok: true,
      text: "",
      json: path === "/api/v1/surveys/new_paid_survey"
        ? { status: ++reads === 1 ? "draft" : "active" }
        : path.includes("frequencies?panel_id=open")
          ? [{
              question_id: "Q1", text: "When do you want a croissant?", total_responses: 2,
              distribution: [{ value: "Morning", count: 2 }],
            }]
          : { complete: 2 },
    }));

    const quote = await POST(request({
      prompt: "When do shoppers want croissants? password=internal-example",
      maxBudgetUsdc: FLASHPOINT_SURVEY_BUDGET_USDC,
    }));
    expect(quote.status).toBe(201);
    const { job } = await quote.json();
    expect(job).toMatchObject({ maxBudgetUsdc: 1.5, spentUsdc: 0, status: "AWAITING_APPROVAL", flashpoint: { mode: "live", surveyUrl: null } });
    expect(callTool).not.toHaveBeenCalled();
    expect(restGet).not.toHaveBeenCalled();

    const pending = run(job.id);
    try {
      await Promise.race([
        started,
        pending.then(() => { throw new Error("Approval completed before reaching Flashpoint."); }),
      ]);
      expect((await (await run(job.id)).json()).job.status).toBe("RUNNING");
      expect(callTool).toHaveBeenCalledTimes(1);
    } finally {
      releaseProvider();
    }
    const ready = await pending;
    expect(ready.status).toBe(200);
    const { job: live } = await ready.json();
    expect(live).toMatchObject({
      status: "DONE", spentUsdc: 1,
      flashpoint: {
        confirmedResponses: 2,
        surveyUrl: payload.public_url,
        frequencies: [{ question: "When do you want a croissant?", total: 2, answers: [{ label: "Morning", count: 2 }] }],
      },
    });
    expect(callTool).toHaveBeenCalledTimes(2);
    expect(callTool.mock.calls[0][1]?.brief).toMatch(/surveycheck/i);
    expect(callTool.mock.calls[0][1]?.brief).toMatch(/run_qa_round/i);
    expect(callTool.mock.calls[0][1]?.brief).not.toMatch(/internal-example/);
    expect(callTool.mock.calls[1]).toEqual(["tool_survey", expect.objectContaining({
      brief: expect.stringContaining("publish_survey"),
      survey_id: payload.survey_id,
      conversation_id: payload.conversation_id,
    })]);
    expect((await (await run(job.id)).json()).job).toEqual(live);
    expect(callTool).toHaveBeenCalledTimes(2);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: existing.id } })).status).toBe("LIVE");
    expect((await prisma.demoBudget.findUniqueOrThrow({ where: { id: "flashpoint" } })).reservedMicros).toBe(1_500_000);

    const params = { params: Promise.resolve({ id: job.id }) };
    expect((await sync(request({}), params)).status).toBe(200);
    expect(restGet.mock.calls.flat()).toContain("/api/v1/surveys/new_paid_survey/analytics?panel_id=open");
    expect(callTool).toHaveBeenCalledTimes(2);
    await saveOwnedShop("paid_research_other", profile);
    signIn("paid_research_other");
    expect((await sync(request({}), params)).status).toBe(404);
  });

  it("records an ambiguous payment and avoids paid retries or unrelated confirms", async () => {
    vi.stubEnv("SHELFPULSE_ENABLE_PAID_RESEARCH", "1");
    await saveOwnedShop("paid_failure_owner", profile);
    signIn("paid_failure_owner");
    const calls = vi.spyOn(FlashpointMCPClient.prototype, "callTool")
      .mockResolvedValueOnce({
        content: "Please confirm to recruit respondents and publish. x402_payment_required.",
        conversationId: "unexpected_recruitment",
        chargedUsdc: 0.5, isError: false,
      })
      .mockResolvedValueOnce({
        content: "Timed out", chargedUsdc: 0, isError: true, paymentUncertain: true,
      });

    const createPaid = async () => (await (await POST(request({
      prompt: "Do visitors want to buy more pastries after lunch?",
      maxBudgetUsdc: FLASHPOINT_SURVEY_BUDGET_USDC,
    }))).json()).job;

    const unexpected = await createPaid();
    const failed = await run(unexpected.id);
    expect(failed.status).toBe(409);
    expect((await failed.json()).job).toMatchObject({ status: "FAILED", spentUsdc: 0.5 });
    expect(calls).toHaveBeenCalledTimes(1);

    const timedOut = await createPaid();
    const outcome = await run(timedOut.id);
    expect(outcome.status).toBe(409);
    expect((await outcome.json()).job).toMatchObject({ status: "FAILED", flashpoint: { spendingUnconfirmed: true } });
    expect((await run(timedOut.id)).status).toBe(409);
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it("recognizes publication from MCP when wallet REST is unauthorized and budgets an explicitly approved sync", async () => {
    vi.stubEnv("SHELFPULSE_ENABLE_PAID_RESEARCH", "1");
    vi.stubEnv("FLASHPOINT_SURVEYS_BEARER_TOKEN", "");
    await saveOwnedShop("wallet_rest_owner", profile);
    signIn("wallet_rest_owner");
    const surveyId = "wallet_rest_survey";
    const calls = vi.spyOn(FlashpointMCPClient.prototype, "callTool")
      .mockResolvedValueOnce({
        content: JSON.stringify({ survey_id: surveyId, message: "Ready to publish. Please confirm to proceed." }),
        conversationId: "wallet_rest_convo", chargedUsdc: 0.5, isError: false,
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({ survey_id: surveyId, status: "active" }),
        conversationId: "wallet_rest_convo", chargedUsdc: 0.5, isError: false,
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({
          survey_id: surveyId, status: "active", panel_id: "open", complete: 8,
          frequencies: [{ question: "What did you come to buy?", total: 8, answers: [{ label: "Croissant", count: 6 }] }],
        }),
        chargedUsdc: 0.5, isError: false,
      });
    const rest = vi.spyOn(FlashpointMCPClient.prototype, "restGet")
      .mockResolvedValue({ status: 401, ok: false, text: "", json: null });
    const quote = await POST(request({ prompt: "Should we bake more croissants?", maxBudgetUsdc: FLASHPOINT_SURVEY_BUDGET_USDC }));
    const { job } = await quote.json();
    const live = (await (await run(job.id)).json()).job;
    expect(live).toMatchObject({
      status: "DONE", spentUsdc: 1,
      flashpoint: {
        surveyUrl: `https://flashpoint.ai/s/${surveyId}`,
        canWalletSync: true,
        message: expect.stringContaining("denied wallet access"),
      },
    });
    expect(rest.mock.calls.every(([path]) => path.includes("/analytics"))).toBe(true);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(calls.mock.calls[1][1]).toMatchObject({
      brief: expect.stringContaining("publish_survey"),
      survey_id: surveyId,
      conversation_id: "wallet_rest_convo",
    });
    expect(calls.mock.calls[1][1].brief).toMatch(/publish_readiness/i);

    const params = { params: Promise.resolve({ id: job.id }) };
    expect((await sync(request({}), params)).status).toBe(409);
    expect(calls).toHaveBeenCalledTimes(2);
    const paidRead = () => recover(request({ action: "wallet_sync", expectedSpentUsdc: 1 }), params);
    const refreshed = (await (await paidRead()).json()).job;
    expect(refreshed).toMatchObject({ status: "DONE", spentUsdc: 1.5, flashpoint: { confirmedResponses: 8, canWalletSync: false } });
    expect(calls.mock.calls[2][1]).toMatchObject({ survey_id: surveyId, brief: expect.stringContaining("panel_id=open") });
    expect((await paidRead()).status).toBe(409);
    expect(calls).toHaveBeenCalledTimes(3);
  });

  it("resumes the saved draft from a failed REST check without creating a new survey", async () => {
    vi.stubEnv("SHELFPULSE_ENABLE_PAID_RESEARCH", "1");
    vi.stubEnv("FLASHPOINT_SURVEYS_BEARER_TOKEN", "");
    await saveOwnedShop("wallet_resume_owner", profile);
    signIn("wallet_resume_owner");
    const quote = await POST(request({ prompt: "When do customers buy croissants?", maxBudgetUsdc: FLASHPOINT_SURVEY_BUDGET_USDC }));
    const { job } = await quote.json();
    await prisma.researchJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED", surveyId: "existing_wallet_draft", spentUsdc: 0.5,
        approvedAt: new Date(), finishedAt: new Date(),
        flashpointJson: JSON.stringify({
          mode: "live", conversationId: "saved_wallet_conversation",
          surveyUrl: "https://flashpoint.ai/s/existing_wallet_draft",
        }),
      },
    });
    const calls = vi.spyOn(FlashpointMCPClient.prototype, "callTool").mockResolvedValue({
      content: "Your survey is now live.",
      conversationId: "saved_wallet_conversation",
      chargedUsdc: 0.5, isError: false,
    });
    vi.spyOn(FlashpointMCPClient.prototype, "restGet").mockResolvedValue({ status: 401, ok: false, text: "", json: null });
    const params = { params: Promise.resolve({ id: job.id }) };
    expect((await sync(request({}), params)).status).toBe(409);
    expect(calls).not.toHaveBeenCalled();

    const retry = () => recover(request({ action: "resume", expectedSpentUsdc: 0.5 }), params);
    const resumed = (await (await retry()).json()).job;
    expect(resumed).toMatchObject({
      status: "DONE", spentUsdc: 1,
      flashpoint: { surveyUrl: "https://flashpoint.ai/s/existing_wallet_draft", canResume: false },
    });
    expect(calls.mock.calls).toHaveLength(1);
    expect(calls.mock.calls[0]).toEqual(["tool_survey", expect.objectContaining({
      brief: expect.stringContaining("publish_survey"),
      survey_id: "existing_wallet_draft",
      conversation_id: "saved_wallet_conversation",
    })]);
    expect((await retry()).status).toBe(409);
  });

});
