import { type Page, expect, test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, signInUi, signUpUi, uniqueEmail } from "./helpers";

/** Converts plan millimetres to page pixels using the editor's exposed view transform. */
async function mmToPage(page: Page, x: number, z: number): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId("plan-canvas");
  const box = (await canvas.boundingBox())!;
  const [scale, ox, oy] = await Promise.all(
    ["data-scale", "data-ox", "data-oy"].map(async (a) => Number(await canvas.getAttribute(a))),
  );
  return { x: box.x + ox! + x * scale!, y: box.y + oy! + z * scale! };
}

async function moveTo(page: Page, x: number, z: number) {
  const p = await mmToPage(page, x, z);
  await page.mouse.move(p.x, p.y);
}

async function clickAt(page: Page, x: number, z: number) {
  const p = await mmToPage(page, x, z);
  await page.mouse.click(p.x, p.y);
}

/** Types a length (cm) for the next wall in the direction of the mouse, then presses Enter. */
async function typedWall(page: Page, towards: [number, number], cm: string) {
  await moveTo(page, ...towards);
  await page.keyboard.type(cm);
  await page.keyboard.press("Enter");
}

/** Waits for an edit to be picked up by autosave and then saved. */
async function waitSaved(page: Page) {
  const status = page.getByTestId("save-status");
  await expect(status).toHaveAttribute("data-state", /unsaved|saving/);
  await expect(status).toHaveAttribute("data-state", "saved", { timeout: 10_000 });
}

test.describe("Sprint 6: 2D floor plan editor and sample plans", () => {
  test("acceptance: drawing a 4.20 × 3.60 m room shows 15.12 m²; undo/redo; reload restores the exact plan", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await signUpUi(page, uniqueEmail("planner"), "Pia Planner");
    await page.goto("/en/planner");

    // No homes yet: the "new home" form opens with a blank plan selected.
    await page.getByLabel("Home name").fill("E2E flat");
    await page.getByTestId("create-home").click();
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId("editor-title")).toHaveText("E2E flat");
    await expect(page.getByTestId("plan-canvas")).toBeVisible();

    // Draw the room with the wall tool and typed lengths.
    await page.getByTestId("tool-wall").click();
    await clickAt(page, 0, 0);
    await typedWall(page, [3000, 0], "420");
    await typedWall(page, [4200, 3000], "360");
    await typedWall(page, [0, 3600], "420");
    await clickAt(page, 0, 0); // back to the first corner closes the room

    await expect(page.getByTestId("total-area")).toHaveText("15.12 m²");
    await expect(page.getByTestId("room-row")).toHaveCount(1);

    // Undo the closing wall: no room. Redo: the room is back.
    await page.getByTestId("undo").click();
    await expect(page.getByTestId("room-row")).toHaveCount(0);
    await page.getByTestId("redo").click();
    await expect(page.getByTestId("total-area")).toHaveText("15.12 m²");

    // Keyboard shortcuts too.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    await expect(page.getByTestId("room-row")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+z");
    await expect(page.getByTestId("total-area")).toHaveText("15.12 m²");

    // Autosave, then reload restores the exact plan.
    await waitSaved(page);
    await page.reload();
    await expect(page.getByTestId("total-area")).toHaveText("15.12 m²");

    // Select the top wall and type a new length: the shared corner moves with it.
    await page.getByTestId("tool-select").click();
    await clickAt(page, 2100, 0);
    await expect(page.getByTestId("wall-properties")).toBeVisible();
    await expect(page.getByLabel("Length (cm)")).toHaveValue("420");
    await page.getByLabel("Length (cm)").fill("500");
    await page.getByLabel("Length (cm)").press("Enter");
    await expect(page.getByTestId("total-area")).toHaveText("16.56 m²");

    // Add a door on the left wall and select it.
    await page.getByTestId("tool-door").click();
    await moveTo(page, 0, 1800);
    await clickAt(page, 0, 1800);
    await page.getByTestId("tool-select").click();
    await clickAt(page, 0, 1800);
    await expect(page.getByTestId("opening-properties")).toBeVisible();
    await expect(page.getByLabel("Width (cm)")).toHaveValue("90");

    // Name the room.
    await page.getByTestId("room-row").click();
    await page.getByLabel("Name").fill("Living room");
    await page.getByLabel("Name").press("Enter");
    await expect(page.getByTestId("room-row")).toContainText("Living room");

    await waitSaved(page);
    await page.reload();
    await expect(page.getByTestId("room-row")).toContainText("Living room");
    await expect(page.getByTestId("total-area")).toHaveText("16.56 m²");

    // My homes shows the plan with its area.
    await page.goto("/en/planner");
    await expect(page.getByTestId("home-list")).toContainText("E2E flat");
    await expect(page.getByTestId("home-list")).toContainText("16.56 m²");
  });

  test("acceptance: a sample plan can be copied into My homes and edited", async ({ page }) => {
    await signUpUi(page, uniqueEmail("sample"), "Sami Sample");
    await page.goto("/en/planner");
    await page.getByLabel("Home name").fill("From a sample");
    await page.locator('[data-testid="sample-option"][data-slug="two-bedroom-compact"]').click();
    await page.getByTestId("create-home").click();
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);

    await expect(page.getByTestId("room-row")).toHaveCount(6);
    await expect(page.getByTestId("room-list")).toContainText("Main bedroom");

    await page.getByTestId("room-row").filter({ hasText: "Main bedroom" }).click();
    await page.getByLabel("Name").fill("Our bedroom");
    await page.getByLabel("Name").press("Enter");
    await waitSaved(page);
    await page.reload();
    await expect(page.getByTestId("room-list")).toContainText("Our bedroom");
  });

  test("admins manage the sample plan library", async ({ page }) => {
    await signInUi(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto("/en/admin/samples");
    await expect(page.getByTestId("admin-samples").getByRole("listitem")).not.toHaveCount(0);
    const count = await page.getByTestId("admin-samples").getByRole("listitem").count();
    expect(count).toBeGreaterThanOrEqual(15);
    await page.getByRole("link", { name: "Edit plan" }).first().click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    await expect(page.getByTestId("room-row").first()).toBeVisible();
  });
});
