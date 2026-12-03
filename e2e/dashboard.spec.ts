import { test, expect, devices } from "@playwright/test";

const surveyUrl = "https://app.flashpoint.ai/s/surv_pulse_demo_001";

test("logs waste, publishes a QR survey and issues a single-use phone promo", async ({ page, browser, baseURL }) => {
  await page.goto("/dashboard");
  await page.getByTestId("tab-ops").click();
  await page.getByTestId("quick-log-status-LEFTOVER").click();
  await page.getByTestId("quick-log-qty").fill("3");
  await page.getByTestId("quick-log-submit").click();
  await expect(page.getByTestId("quick-log-ok")).toContainText("Logged 3× Croissant leftover");
  await expect(page.getByTestId("metric-Waste today")).toContainText("1");

  await page.getByTestId("tab-research").click();
  await page.getByTestId("copilot-pulse_survey").click();
  const modal = page.getByTestId("qr-modal");
  const link = modal.getByRole("link", { name: "Open pulse survey" });
  await expect(link).toHaveAttribute("href", surveyUrl);
  await expect(modal.locator("svg")).toBeVisible();

  const phone = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  try {
    await phone.route(surveyUrl, (route) => route.fulfill({
      contentType: "text/html",
      body: `<form action="${baseURL}/claim"><input type="hidden" name="response_id" value="resp_mock_e2e_001"><button>Finish survey</button></form>`,
    }));
    const respondent = await phone.newPage();
    await respondent.goto((await link.getAttribute("href"))!);
    await respondent.getByRole("button", { name: "Finish survey" }).click();
    await expect(respondent).toHaveURL(/\/claim\?response_id=resp_mock_e2e_001$/);
    const code = respondent.getByTestId("promo-code");
    await expect(code).toHaveText(/^SP-[A-F0-9]{12}$/);
    const value = await code.innerText();

    await respondent.reload();
    await expect(code).toHaveText(value);

    await modal.getByRole("button", { name: "Close" }).click();
    await page.getByLabel("Promo code").fill(value);
    await page.getByRole("button", { name: "Redeem code" }).click();
    await expect(page.getByText("Promo redeemed.")).toBeVisible();
    await page.getByLabel("Promo code").fill(value);
    await page.getByRole("button", { name: "Redeem code" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "This code is unknown or already redeemed." })).toBeVisible();

    await page.getByTestId("mailing-emails").fill("you+1@example.com\nyou+2@example.com");
    await page.getByTestId("mailing-prepare").click();
    await expect(page.getByTestId("mailing-ok")).toContainText("Ready to email");
    await page.getByTestId("mailing-confirm").click();
    await expect(page.getByTestId("mailing-ok")).toContainText("Demo send complete");

    await page.getByTestId("sync-analytics").click();
    await page.getByTestId("tab-insights").click();
    await expect(page.getByTestId("segment-chart")).toContainText("QR responses:");
    await expect(page.getByTestId("action-items-list")).toBeVisible();

    await respondent.reload();
    await expect(respondent.getByText("This code has already been redeemed.")).toBeVisible();
  } finally {
    await phone.close();
  }
});

test("claim page handles missing response", async ({ page }) => {
  await page.goto("/claim");
  await expect(page.getByText(/Missing response_id/i)).toBeVisible();
});
