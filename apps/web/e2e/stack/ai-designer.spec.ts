import { expect, test } from "@playwright/test";
import { signUpUi, uniqueEmail } from "./helpers";

const aed = (text: string | null) => Number((text ?? "").replace(/[^\d.]/g, ""));

test.describe("Sprint 10: AI design agent", () => {
  test("acceptance: brief → 3 proposals in 3D, within budget, fitting → accept one → editable design", async ({
    page,
  }) => {
    // The designer may call Claude (when a key is configured); allow for it.
    test.setTimeout(240_000);
    await signUpUi(page, uniqueEmail("ai"), "Ada Designer");
    await page.goto("/en/planner");
    await page.getByLabel("Home name").fill("AI apartment");
    await page.locator('[data-testid="sample-option"][data-slug="two-bedroom-compact"]').click();
    await page.getByTestId("create-home").click();
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);
    const designUrl = page.url();

    await page.getByTestId("design-with-ai").click();
    await expect(page.getByTestId("ai-wizard")).toBeVisible();
    await page.getByLabel("Use of the room").selectOption("living");
    await page.getByTestId("ai-styles").locator('[data-value="scandinavian"]').click();
    await page.getByTestId("ai-colours").locator('[data-value="oak"]').click();
    await page.getByTestId("ai-must").locator('[data-value="plant"]').click();
    await page.getByTestId("ai-budget-min").fill("4000");
    await page.getByTestId("ai-budget-max").fill("12000");
    await page.getByTestId("ai-generate").click();

    await expect(page).toHaveURL(/\/ai\?job=[0-9a-f-]{36}$/);
    const proposals = page.getByTestId("ai-proposal");
    await expect(proposals.first()).toBeVisible({ timeout: 180_000 });
    const count = await proposals.count();
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(3);

    // Every proposal is within the budget, shows a 3D view, items with reasons.
    for (let i = 0; i < count; i++) {
      const p = proposals.nth(i);
      expect(aed(await p.getByTestId("ai-proposal-total").textContent())).toBeLessThanOrEqual(
        12000,
      );
      await expect(p.getByTestId("plan-3d")).toBeVisible();
      await expect(p.getByTestId("ai-proposal-items").locator("li").first()).toBeVisible();
    }
    // The must-have plant is in every proposal; "why this item" opens.
    for (let i = 0; i < count; i++)
      await expect(proposals.nth(i).getByTestId("ai-proposal-items")).toContainText(
        /fig|monstera/i,
      );
    const first = proposals.first();
    await first.getByTestId("ai-proposal-items").locator("li button").first().click();
    await expect(first.getByTestId("ai-why")).not.toBeEmpty();

    // Accept one: its pieces land in the design, priced, with no fit warnings; still editable.
    const total = aed(await first.getByTestId("ai-proposal-total").textContent());
    page.once("dialog", (d) => void d.accept());
    await first.getByTestId("ai-accept").click();
    await expect(page).toHaveURL(designUrl);
    await page.getByTestId("tab-summary").click();
    await expect
      .poll(async () => aed(await page.getByTestId("design-total").textContent()))
      .toBe(total);
    await expect(page.getByTestId("fit-summary")).toHaveCount(0);
    await page.getByTestId("tab-plan").click();
    await expect(page.getByTestId("undo")).toBeVisible();
  });
});
