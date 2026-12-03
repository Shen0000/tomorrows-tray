import { expect, test } from "@playwright/test";

test("previews a free research plan, approves it, and reopens the result from history", async ({ page }) => {
  const question = "Why do we keep selling out of croissants before lunch?";
  await page.goto("/dashboard");
  await page.getByRole("tab", { name: "Research" }).click();
  await page.getByLabel("Research question").fill(question);
  await page.getByRole("button", { name: "Preview $0 plan" }).click();
  const card = page.getByRole("article", { name: question });
  await expect(card).toContainText("Awaiting approval · Quote 0.00 USDC");
  await expect(card.getByText("Research findings")).toHaveCount(0);

  await card.getByRole("button", { name: "Approve and run for $0" }).click();
  await expect(card).toContainText("Complete · Spent 0.00 USDC");
  await expect(card.getByText("Customer survey draft")).toBeVisible();

  await page.reload();
  await page.getByRole("tab", { name: "Research" }).click();
  await expect(card).toContainText("Complete · Spent 0.00 USDC");
  await card.getByRole("button", { name: new RegExp(`^${question.slice(0, -1)}`) }).click();
  await expect(card.getByText("Customer survey draft")).toBeVisible();
});

test("approves a Flashpoint demo survey and shows its QR and synced responses", async ({ page }) => {
  const question = "Would customers come back later for a second croissant batch?";
  await page.goto("/dashboard");
  await page.getByRole("tab", { name: "Research" }).click();
  await page.getByLabel("Research question").fill(question);
  await page.getByLabel("Research method").selectOption("flashpoint");
  await page.getByRole("button", { name: "Preview Flashpoint plan" }).click();
  const card = page.getByRole("article", { name: question });
  await expect(card).toContainText("Awaiting approval");
  await expect(card.getByRole("link", { name: "Open survey link" })).toHaveCount(0);
  await card.getByRole("button", { name: "Approve Flashpoint demo" }).click();
  await expect(card).toContainText("Complete · Spent 0.00 USDC");
  await expect(card.getByRole("link", { name: "Open survey link" })).toBeVisible();
  await card.getByRole("button", { name: "Show survey QR" }).click();
  await expect(page.getByRole("dialog").locator("svg")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("tab", { name: "Insights" }).click();
  await page.getByRole("button", { name: "Sync all responses" }).click();
  await expect(page.getByText(/Synced \d+\/\d+ survey/)).toBeVisible();
  const results = page.getByRole("button", { name: new RegExp(question.slice(0, -1)) });
  await expect(results).toContainText("4 responses");
  await results.click();
  const insightsResponses = page.getByRole("list", { name: "Responses by question" });
  await expect(insightsResponses.getByRole("listitem")).toContainText("Would you come back later for your first choice?");
  await expect(insightsResponses.getByText("Yes", { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByRole("tab", { name: "Research" }).click();
  await card.getByRole("button", { name: new RegExp(question.slice(0, -1)) }).click();
  const historyResponses = card.getByRole("list", { name: "Responses by question" });
  await expect(historyResponses.getByRole("listitem")).toContainText("4 responses");
  await expect(historyResponses.getByText("3", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("resumes an already-paid research job instead of creating another survey", async ({ page }) => {
  const prompt = "Would regulars come back later for croissants?";
  const job = {
    id: "existingresearchjob",
    prompt,
    status: "FAILED",
    maxBudgetUsdc: 2.5,
    spentUsdc: 0.5,
    plan: null,
    result: null,
    flashpoint: {
      mode: "live",
      surveyUrl: null,
      canSync: true,
      canResume: true,
      canWalletSync: false,
      remainingUsdc: 1,
      confirmedResponses: null,
      syncedAt: null,
      frequencies: [],
      message: "Flashpoint denied wallet access.",
      spendingUnconfirmed: false,
    },
  };

  await page.route("**/api/research", (route) => route.fulfill({ json: { jobs: [job], nextCursor: null } }));
  await page.route("**/api/research/existingresearchjob/recover", (route) => {
    expect(route.request().postDataJSON()).toEqual({ action: "resume", expectedSpentUsdc: 0.5 });
    return route.fulfill({
      json: {
        job: {
          ...job,
          status: "DONE",
          spentUsdc: 1,
          flashpoint: {
            ...job.flashpoint, surveyUrl: "https://flashpoint.ai/s/existing", canResume: false,
            remainingUsdc: 0.5, message: null,
          },
        },
      },
    });
  });

  await page.goto("/dashboard");
  await page.getByRole("tab", { name: "Research" }).click();
  const card = page.getByRole("article", { name: prompt });
  await card.getByRole("button", { name: /Would regulars come back/ }).click();
  await card.getByRole("button", { name: "Resume publish · up to 1.00 USDC" }).click();
  await expect(card.getByRole("link", { name: "Open survey link" })).toHaveAttribute("href", "https://flashpoint.ai/s/existing");
  await expect(card).toContainText("Complete · Spent 1.00 USDC");
});
