import { test, expect } from "@playwright/test";

const surveyUrl = "https://app.flashpoint.ai/s/surv_pulse_demo_001";

test("logs waste, publishes a QR survey, emails, and syncs insights", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByTestId("tab-ops").click();
  const overview = page.getByRole("tabpanel", { name: "Overview" });
  await expect(overview.getByText("QR responses", { exact: true })).toBeVisible();
  await expect(overview.getByText("Email responses", { exact: true })).toHaveCount(0);
  await page.getByTestId("quick-log-status-LEFTOVER").click();
  await page.getByTestId("quick-log-qty").fill("3");
  await page.getByTestId("quick-log-submit").click();
  await expect(page.getByTestId("quick-log-ok")).toContainText("Logged 3× Croissant leftover");
  const addedLog = page.getByRole("region", { name: "Today’s logs" }).getByRole("listitem").filter({ hasText: "3×" });
  const deleteLog = addedLog.getByRole("button", { name: "Delete" });
  await expect(deleteLog).toHaveCSS("background-color", "rgb(163, 63, 44)");

  await page.getByTestId("tab-research").click();
  await expect(page.getByRole("region", { name: "Pulse survey" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Survey QR" })).toBeVisible();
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
  await expect(page.getByTestId("action-items-list").getByRole("listitem")).not.toHaveCount(0);

  await page.getByTestId("tab-ops").click();
  page.once("dialog", (dialog) => dialog.accept());
  await deleteLog.click();
  await expect(addedLog).toHaveCount(0);
});

test("claim page explains promos are disabled", async ({ page }) => {
  await page.goto("/claim");
  await expect(page.getByText(/Promos are disabled/i)).toBeVisible();
});

test("dashboard tabs support keyboard navigation on desktop and mobile", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Tomorrow’s Tray dashboard" })).toBeVisible();

  const tabs = page.getByRole("tablist", { name: "Dashboard sections" });
  const overview = tabs.getByRole("tab", { name: "Overview" });
  const research = tabs.getByRole("tab", { name: "Research" });
  const insights = tabs.getByRole("tab", { name: "Insights" });

  await expect(tabs).toHaveAttribute("aria-orientation", "vertical");
  await overview.focus();
  await overview.press("ArrowDown");
  await expect(research).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Research" })).toBeVisible();

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(tabs).toHaveAttribute("aria-orientation", "horizontal");
  await research.press("ArrowRight");
  await expect(insights).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Insights" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
