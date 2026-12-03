import { test, expect } from "@playwright/test";

test.describe("dashboard happy path (mocked research)", () => {
  test("loads metrics and quick-log UI", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByText("ShelfPulse")).toBeVisible();
    await expect(page.getByTestId("quick-log-submit")).toBeVisible();
    await expect(page.getByTestId("copilot-pulse_survey")).toBeVisible();
    await expect(page.getByTestId("chart-empty").or(page.getByTestId("segment-chart"))).toBeVisible();
  });

  test("claim page handles missing response", async ({ page }) => {
    await page.goto("/claim");
    await expect(page.getByText(/Missing response_id/i)).toBeVisible();
  });
});
