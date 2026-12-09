import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { signUpUi, uniqueEmail } from "./helpers";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, "..", "fixtures");
// Rendered room (services/vision synthetic seed 2) with the true corner pixels of each photo.
const truth = JSON.parse(readFileSync(path.join(fixtures, "room-photos.json"), "utf8")) as {
  room: { widthMm: number; depthMm: number; ceilingMm: number };
  photos: {
    file: string;
    width: number;
    floor: [number, number][];
    ceiling: { corner: number; point: [number, number] } | null;
  }[];
};

const within = (value: number, expected: number, tolerance = 0.05) =>
  Math.abs(value / expected - 1) <= tolerance;

test.describe("Sprint 9: room photos to a true-scale room, and the shopper's own items", () => {
  test("acceptance: 4 photos → corners + one measurement → room within ±5 %, style editable, opens in the planner", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signUpUi(page, uniqueEmail("photos"), "Pat Photos");
    await page.goto("/en/planner");
    await page.getByTestId("room-photos-link").click();
    await expect(page).toHaveURL(/\/en\/planner\/photos$/);

    await page
      .getByTestId("room-photo-files")
      .setInputFiles(truth.photos.map((p) => path.join(fixtures, p.file)));
    await expect(page.getByTestId("room-photo-list").locator("li")).toHaveCount(4);
    await page.getByTestId("analyse-photos").click();
    await expect(page).toHaveURL(/\/en\/planner\/photos\?job=[0-9a-f-]{36}$/);
    await expect(page.getByTestId("tap-photo")).toHaveCount(4, { timeout: 90_000 });

    // Tap the floor corners (and a ceiling corner) the way the guide asks.
    for (const [i, p] of truth.photos.entries()) {
      const figure = page.getByTestId("tap-photo").nth(i);
      const overlay = figure.getByTestId("tap-overlay");
      await overlay.scrollIntoViewIfNeeded();
      const box = (await overlay.boundingBox())!;
      const s = box.width / p.width;
      for (const [u, v] of p.floor) await page.mouse.click(box.x + u * s, box.y + v * s);
      if (p.ceiling) {
        await figure.getByTestId("tap-ceiling").click();
        const again = (await overlay.boundingBox())!;
        await page.mouse.click(again.x + p.ceiling.point[0] * s, again.y + p.ceiling.point[1] * s);
      }
    }

    // One real measurement: wall 1 (first photo).
    await page.getByTestId("measurement-value").fill(String(truth.room.widthMm / 10));
    const dims = page.getByTestId("room-dimensions");
    await expect(dims).toBeVisible();
    expect(within(Number(await dims.getAttribute("data-width")), truth.room.widthMm, 0.01)).toBe(
      true,
    );
    expect(within(Number(await dims.getAttribute("data-depth")), truth.room.depthMm)).toBe(true);
    await expect(page.getByTestId("room-ceiling")).toContainText("Ceiling height");

    // No style reader in this stack: the shopper describes the style (and could edit a read one).
    await page.getByTestId("style-summary").fill("Scandinavian, light oak, white walls");
    // Keep the existing bed.
    await page.getByTestId("add-keep").click();
    const keep = page.getByTestId("keep-item");
    await keep.getByLabel("Name").fill("Our bed");
    await keep.getByLabel("W").fill("160");
    await keep.getByLabel("D").fill("205");
    await keep.getByLabel("H").fill("45");
    // A real user scrolls with the wheel: the page must scroll down to the create button.
    await page.mouse.move(700, 500);
    // Start from the top, as a user does (tapping above scrolled the page programmatically).
    await page.evaluate(() => {
      document.querySelector("main")?.scrollTo(0, 0);
      window.scrollTo(0, 0);
    });
    const button = page.getByTestId("accept-room");
    const viewport = page.viewportSize()!;
    for (let i = 0; i < 40; i++) {
      const box = await button.boundingBox();
      if (box && box.y >= 0 && box.y + box.height <= viewport.height) break;
      await page.mouse.wheel(0, 250);
    }
    await expect(page.getByTestId("accept-room")).toBeInViewport();
    await page.getByLabel("Home name").fill("Photo bedroom");
    await page.getByLabel("Type").selectOption("bedroom");
    await page.getByTestId("accept-room").click();

    // Opens in the planner at the reconstructed size, with the bed as the shopper's own item.
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId("editor-title")).toHaveText("Photo bedroom");
    await page.getByTestId("tab-plan").click();
    await expect(page.getByTestId("room-row")).toHaveCount(1);
    const area = Number(
      ((await page.getByTestId("total-area").textContent()) ?? "").replace(/[^\d.]/g, ""),
    );
    expect(within(area, (truth.room.widthMm * truth.room.depthMm) / 1e6)).toBe(true);
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-own-count")).toContainText("1 of your own items");
    await expect(page.getByTestId("design-total")).toHaveText("AED 0.00");
    await page.getByTestId("tab-mine").click();
    await expect(page.getByTestId("own-item").filter({ hasText: "Our bed" })).toHaveCount(1);
  });

  test("own items: add from the planner, placed at true size, never in the cart", async ({
    page,
  }) => {
    await signUpUi(page, uniqueEmail("own"), "Olu Owner");
    await page.goto("/en/planner");
    await page.getByLabel("Home name").fill("Own items flat");
    await page.locator('[data-testid="sample-option"][data-slug="two-bedroom-compact"]').click();
    await page.getByTestId("create-home").click();
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);

    await page.getByTestId("tab-mine").click();
    await page.getByTestId("add-own-item").click();
    const form = page.getByTestId("own-item-form");
    await form.getByLabel("Name").fill("Grandma's armchair");
    await form.getByLabel("Width (cm)").fill("80");
    await form.getByLabel("Depth (cm)").fill("85");
    await form.getByLabel("Height (cm)").fill("95");
    await page.getByTestId("save-own-item").click();

    // Saved to the library and placed in the design (selected, shown as not for sale).
    await expect(page.getByTestId("item-properties")).toContainText("Grandma's armchair");
    await expect(page.getByTestId("item-dimensions")).toHaveText("80 cm × 85 cm × 95 cm");
    await expect(page.getByTestId("own-item-note")).toHaveText("Your own item: not for sale");
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-own-count")).toBeVisible();
    await expect(page.getByTestId("design-total")).toHaveText("AED 0.00");
    await expect(page.getByTestId("add-design-to-cart")).toBeDisabled();

    // It survives a reload, and the library keeps it for other designs.
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved", {
      timeout: 10_000,
    });
    await page.reload();
    await page.getByTestId("tab-mine").click();
    await expect(page.getByTestId("own-item")).toHaveCount(1);
  });
});
