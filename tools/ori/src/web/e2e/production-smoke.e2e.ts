import { expect, test } from "./fixtures";

test("loads Ori and reads production health", async ({ page }) => {
  await page.goto("/");
  const health = await page.evaluate(async () => {
    const response = await fetch("/api/health");
    if (!response.ok) throw new Error(`Ori API returned ${response.status}`);
    return response.json();
  });
  expect(health).toMatchObject({ app: "ori", message: "ok" });
  await expect(page.getByRole("button", { name: /Search|Show sidebar/ }).first()).toBeVisible();
});
