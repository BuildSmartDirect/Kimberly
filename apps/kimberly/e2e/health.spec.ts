import { expect, test } from "@playwright/test";

test("homepage shows Kimberly is online", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Kimberly is online" })).toBeVisible();
});

test("/api/health returns ok status", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.ok()).toBeTruthy();

  const body = await response.json();
  expect(body.status).toBe("ok");
  expect(typeof body.version).toBe("string");
});
