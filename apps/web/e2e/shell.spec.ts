import { expect, test } from "@playwright/test";

test.describe("app shell", () => {
  test("/ redirects to a locale and renders English left-to-right", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("true scale");
  });

  test("Arabic renders right-to-left", async ({ page }) => {
    await page.goto("/ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("صمّم منزلك");
  });

  test("locale switcher keeps the current page", async ({ page }) => {
    await page.goto("/en/planner");
    await page.getByTestId("locale-switcher").click();
    await expect(page).toHaveURL(/\/ar\/planner$/);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("category mega-menu lists the 21 launch categories and closes on Escape", async ({
    page,
  }) => {
    await page.goto("/en");
    const toggle = page.getByRole("button", { name: "Products", exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const menu = page.getByRole("navigation", { name: "All product categories" });
    await expect(menu.getByRole("link")).toHaveCount(21);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });

  for (const path of ["/en/planner", "/en/vendor", "/en/admin", "/ar/c/lighting"]) {
    test(`route group page ${path} renders`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });
  }

  test("unknown category is a 404", async ({ page }) => {
    const res = await page.goto("/en/c/not-a-category");
    expect(res?.status()).toBe(404);
  });

  test("web health endpoint", async ({ request }) => {
    const res = await request.get("/api/health");
    expect(res.ok()).toBe(true);
    expect(await res.json()).toMatchObject({ status: "ok", service: "web" });
  });
});
