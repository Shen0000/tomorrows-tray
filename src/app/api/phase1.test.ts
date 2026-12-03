import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as saveShop } from "./shop/route";
import { GET as getDashboard } from "./dashboard/route";
import { GET as listDocuments, POST as uploadDocument } from "./documents/route";
import { POST as postWaste } from "./waste/route";
import { POST as postRedeem } from "./redeem/route";
import { POST as postClaim } from "./claim/route";
import { upsertLiveCampaign } from "@/server/campaigns";
import { loadDocumentExcerpts } from "@/server/documents";
import { prisma } from "@/server/db";
import { DEMO_SHOP_NAME, findOwnedShop, getDemoShop } from "@/server/shops";
import { upsertAnalyticsSnapshot } from "@/server/analytics";
import { MOCK_SURVEY_ID } from "@/server/flashpoint/surveyData";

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

function pdfFixture(content: string, pages = 1) {
  // Use real PDF page streams and an ASCII cross-reference table for the upload tests.
  const pageRefs = Array.from({ length: pages }, (_, index) => `${index + 5} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${pageRefs}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...Array.from({ length: pages }, () =>
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>"),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  return pdf + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join("")}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

function postPdf(content: string, name = "menu.pdf") {
  const form = new FormData();
  form.set("kind", "MENU");
  form.set("file", new File([content], name, { type: "application/pdf" }));
  return uploadDocument(new Request("http://localhost/api/documents", { method: "POST", body: form }));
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

  it("extracts PDF text into shop-scoped context and preserves the original upload", async () => {
    signIn("user_pdf");
    expect((await saveShop(json("shop", profile))).status).toBe(200);
    const shop = (await findOwnedShop("user_pdf"))!;
    const original = pdfFixture(
      "BT /F1 12 Tf 14 TL 72 720 Td (Second bake starts at 2pm.) Tj T* (password=internal-secret) Tj ET",
      2,
    );

    const response = await postPdf(original, "menu.PDF");
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const { document } = await response.json();
    expect(document).toMatchObject({ fileName: "menu.PDF", title: "menu.PDF", kind: "MENU" });
    expect(document).not.toHaveProperty("textContent");
    const stored = await prisma.businessDocument.findUniqueOrThrow({ where: { id: document.id } });
    expect(new TextDecoder().decode(stored.fileBytes)).toBe(original);
    expect((stored.textContent.match(/Second bake starts at 2pm\./g) ?? [])).toHaveLength(2);
    const [context] = await loadDocumentExcerpts(shop.id);
    expect(context.excerpt).toContain("Second bake starts at 2pm.\n[redacted]");
    expect(context.excerpt).not.toContain("internal-secret");
  });

  it("rejects unreadable, image-only, and oversized PDFs without saving a document", async () => {
    signIn("user_pdf_rejected");
    expect((await saveShop(json("shop", profile))).status).toBe(200);
    const textBlock = "BT /F1 8 Tf 14 TL 72 720 Td\n" +
      Array.from({ length: 45 }, () => `(${"Croissant ".repeat(8)}) Tj T*`).join("\n") + "\nET";
    const cases = [
      { input: "wrong file type", status: 400, message: "Choose a valid PDF file." },
      { input: "%PDF-1.4\ninvalid", status: 400, message: "Could not read this PDF." },
      { input: pdfFixture("q 20 0 0 20 72 720 cm BI /W 1 /H 1 /CS /RGB /BPC 8 /F /AHx ID ff0000> EI Q"), status: 400, message: "no selectable text" },
      { input: pdfFixture("", 21), status: 413, message: "20 pages or fewer" },
      { input: pdfFixture(textBlock, 20), status: 413, message: "60,000 characters or fewer" },
      { input: "%PDF-1.4\n" + " ".repeat(256 * 1024), status: 413, message: "256 KB or smaller" },
    ];
    for (const { input, status, message } of cases) {
      const response = await postPdf(input);
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(status);
      expect(body.error).toContain(message);
    }
    expect((await (await listDocuments()).json()).documents).toEqual([]);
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

  it("keeps survey ownership exclusive and retires promo claim/redeem", async () => {
    signIn("user_claim_owner");
    await saveShop(json("shop", profile));
    const owner = (await findOwnedShop("user_claim_owner"))!;
    await upsertLiveCampaign({
      shopId: owner.id,
      surveyId: MOCK_SURVEY_ID,
      publicLinkUrl: "https://flashpoint.ai/s/pulse",
    });
    expect((await postClaim()).status).toBe(410);
    expect((await postRedeem()).status).toBe(410);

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
    await upsertAnalyticsSnapshot({
      shopId: owner.id,
      surveyId: MOCK_SURVEY_ID,
      panelId: "open",
      sourceType: "QR_REAL",
      rawJson: JSON.stringify({ total_responses: 1, frequencies: [] }),
    });

    signIn("user_claim_owner");
    expect((await (await getDashboard()).json()).metrics.qrResponses).toBe(1);
  });
});
