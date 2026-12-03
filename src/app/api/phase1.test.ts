import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as saveShop } from "./shop/route";
import { GET as getDashboard } from "./dashboard/route";
import { GET as listDocuments, POST as uploadDocument } from "./documents/route";
import { POST as postWaste } from "./waste/route";
import { POST as postRedeem } from "./redeem/route";
import { POST as postClaim } from "./claim/route";
import { upsertLiveCampaign } from "@/server/campaigns";
import { loadDocumentExcerpts } from "@/server/documents";
import { DEMO_SHOP_NAME, findOwnedShop, getDemoShop } from "@/server/shops";
import { upsertAnalyticsSnapshot } from "@/server/analytics";
import { MOCK_RESPONSE_ID, MOCK_SURVEY_ID } from "@/server/flashpoint/surveyData";

const { clerkAuth } = vi.hoisted(() => ({ clerkAuth: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: clerkAuth }));

function json(path: string, body: unknown) {
  return new Request(`http://localhost/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function signIn(userId: string | null) {
  clerkAuth.mockResolvedValue({ userId });
}

const profile = {
  name: "North Bakery",
  category: "Bakery",
  zipCode: "10001",
  timezone: "America/New_York",
  menuItems: ["Croissant", "Croissant", "Cookie"],
};

describe("Phase 1 owner access", () => {
  beforeEach(() => {
    vi.stubEnv("SHELFPULSE_DEMO_MODE", "0");
    vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_stub");
    vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stub");
    vi.stubEnv("SHELFPULSE_LEGACY_OWNER_USER_ID", "");
    signIn(null);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clerkAuth.mockReset();
  });

  it("requires a session and a saved shop for owner resources", async () => {
    expect((await getDashboard()).status).toBe(401);
    expect((await listDocuments()).status).toBe(401);
    expect((await saveShop(json("shop", profile))).status).toBe(401);
    signIn("user_new");
    expect((await getDashboard()).status).toBe(404);
  });

  it("isolates profiles, logs, uploaded docs, and sanitized Claude context", async () => {
    signIn("user_alpha");
    const saved = await saveShop(json("shop", { ...profile, ownerUserId: "user_beta" }));
    expect(saved.status).toBe(200);
    const alpha = (await findOwnedShop("user_alpha"))!;
    expect(alpha.menuItems).toEqual(["Croissant", "Cookie"]);
    expect(await findOwnedShop("user_beta")).toBeNull();
    expect((await postWaste(json("waste", { itemName: "Cookie", status: "LEFTOVER", quantity: 2 }))).status).toBe(201);

    const form = new FormData();
    form.set("kind", "SOP");
    form.set("title", "Afternoon bake");
    form.set("file", new File(["Second bake starts at 2pm.\npassword=internal-secret\nowner@example.net"], "prep.txt"));
    const uploaded = await uploadDocument(new Request("http://localhost/api/documents", { method: "POST", body: form }));
    expect(uploaded.status).toBe(201);
    const { document } = await uploaded.json();
    expect(document).toHaveProperty("fileName", "prep.txt");
    expect(document).not.toHaveProperty("textContent");
    expect(document).not.toHaveProperty("fileBytes");

    const excerpts = await loadDocumentExcerpts(alpha.id);
    expect(excerpts[0].excerpt).toContain("Second bake starts at 2pm.");
    expect(excerpts[0].excerpt).not.toMatch(/internal-secret|owner@example/);

    signIn("user_beta");
    expect((await saveShop(json("shop", { ...profile, name: "South Bakery" }))).status).toBe(200);
    const beta = (await findOwnedShop("user_beta"))!;
    expect(await loadDocumentExcerpts(beta.id)).toEqual([]);
    expect((await (await listDocuments()).json()).documents).toEqual([]);
    expect((await (await getDashboard()).json()).metrics.wasteToday).toBe(0);

    signIn("user_alpha");
    expect((await (await listDocuments()).json()).documents).toHaveLength(1);
    expect((await (await getDashboard()).json()).metrics.wasteToday).toBe(1);
  });

  it("adopts a legacy shop only for the configured Clerk account", async () => {
    const seed = await getDemoShop();
    vi.stubEnv("SHELFPULSE_LEGACY_OWNER_USER_ID", "user_migration_owner");

    signIn("user_unrelated");
    const unrelated = await saveShop(json("shop", { ...profile, name: DEMO_SHOP_NAME }));
    expect(unrelated.status).toBe(200);
    expect((await findOwnedShop("user_unrelated"))?.id).not.toBe(seed.id);

    signIn("user_migration_owner");
    expect((await saveShop(json("shop", profile))).status).toBe(200);
    expect((await findOwnedShop("user_migration_owner"))?.id).toBe(seed.id);
  });

  it("binds public claims to the campaign and cashier redemption to the owner", async () => {
    signIn("user_claim_owner");
    await saveShop(json("shop", profile));
    const owner = (await findOwnedShop("user_claim_owner"))!;
    const campaign = await upsertLiveCampaign({
      shopId: owner.id,
      surveyId: MOCK_SURVEY_ID,
      publicLinkUrl: "https://flashpoint.ai/s/pulse",
      claimKey: "test_campaign_ownership_key",
    });
    const claimRequest = (key?: string) => json("claim", { response_id: MOCK_RESPONSE_ID, campaign: key });
    signIn(null);
    expect((await postClaim(claimRequest())).status).toBe(404);
    expect((await postClaim(claimRequest("incorrect_campaign_key"))).status).toBe(404);
    const issued = await postClaim(claimRequest(campaign.claimKey!));
    expect(issued.status).toBe(200);
    const { promoCode } = await issued.json();

    signIn("user_other_cashier");
    await saveShop(json("shop", { ...profile, name: "Different Bakery" }));
    const other = (await findOwnedShop("user_other_cashier"))!;
    await expect(upsertLiveCampaign({
      shopId: other.id,
      surveyId: MOCK_SURVEY_ID,
      publicLinkUrl: "https://flashpoint.ai/s/pulse",
    })).rejects.toThrow("already linked");
    await upsertAnalyticsSnapshot({
      shopId: other.id,
      surveyId: MOCK_SURVEY_ID,
      panelId: "open",
      sourceType: "QR_REAL",
      rawJson: JSON.stringify({ totalResponses: 95, buckets: [] }),
    });
    expect((await postRedeem(json("redeem", { promoCode }))).status).toBe(409);

    signIn("user_claim_owner");
    expect((await (await getDashboard()).json()).metrics.qrResponses).toBe(1);
    expect((await postRedeem(json("redeem", { promoCode }))).status).toBe(200);
  });
});
