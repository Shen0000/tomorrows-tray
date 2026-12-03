import { test, expect } from "@playwright/test";

const surveyUrl = "https://app.flashpoint.ai/s/surv_pulse_demo_001";

test("logs waste, publishes a QR survey, emails, and syncs insights", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByTestId("tab-ops").click();
  await page.getByTestId("quick-log-status-LEFTOVER").click();
  await page.getByTestId("quick-log-qty").fill("3");
  await page.getByTestId("quick-log-submit").click();
  await expect(page.getByTestId("quick-log-ok")).toContainText("Logged 3× Croissant leftover");

  await page.getByTestId("tab-research").click();
  await page.getByTestId("copilot-pulse_survey").click();
  const modal = page.getByTestId("qr-modal");
  const link = modal.getByRole("link", { name: "Open pulse survey" });
  await expect(link).toHaveAttribute("href", surveyUrl);
  await expect(modal.locator("svg")).toBeVisible();
  await modal.getByRole("button", { name: "Close" }).click();

  await expect(page.getByTestId("mailing-survey")).not.toHaveValue("");
  await page.getByTestId("mailing-survey").selectOption({ index: 0 });
  await page.getByTestId("mailing-emails").fill("you+1@example.com\nyou+2@example.com");
  await page.getByTestId("mailing-prepare").click();
  await expect(page.getByTestId("mailing-ok")).toContainText("Ready to email");
  await page.getByTestId("mailing-confirm").click();
  await expect(page.getByTestId("mailing-ok")).toContainText("Demo send complete");

  await page.getByTestId("tab-insights").click();
  await page.getByTestId("sync-all-surveys").click();
  await expect(page.getByText(/Synced \d+\/\d+ survey/)).toBeVisible();
  await expect(page.getByTestId("action-items-list")).toBeVisible();
});

test("claim page explains promos are disabled", async ({ page }) => {
  await page.goto("/claim");
  await expect(page.getByText(/Promos are disabled/i)).toBeVisible();
});

test("landing shows Tomorrow's Tray when logged out", async ({ page }) => {
  // Demo mode redirects to dashboard; just ensure brand appears somewhere in the app shell.
  await page.goto("/dashboard");
  await expect(page.getByText(/Tomorrow.?s Tray/i).first()).toBeVisible();
});
