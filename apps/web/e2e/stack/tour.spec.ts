import { type Page, expect, test } from "@playwright/test";
import { API_URL, apiToken, signUpUi, uniqueEmail } from "./helpers";

type Tour = {
  teleport: (x: number, z: number, yawDeg?: number) => unknown;
  look: (pitchDeg: number) => void;
};

/**
 * Two rooms side by side (6 × 5 m living, 3 × 5 m bedroom) joined by a 90 cm door. In the living
 * room two pairs of 1 m boxes leave a 70 cm and a 40 cm gap; the bedroom has a catalog sofa.
 */
function tourScene(sofaVariantId: string) {
  const box = (id: string, x: number) => ({
    id,
    custom: { name: id, widthMm: 1000, depthMm: 1000, heightMm: 900, placement: "floor" },
    pos: [x, 0, 1200],
    rotY: 0,
  });
  return {
    schemaVersion: 1,
    units: "mm",
    floors: [
      {
        id: "f1",
        ceilingHeight: 2700,
        walls: [
          { id: "w1", a: [0, 0], b: [9000, 0], thickness: 100 },
          { id: "w2", a: [9000, 0], b: [9000, 5000], thickness: 100 },
          { id: "w3", a: [9000, 5000], b: [0, 5000], thickness: 100 },
          { id: "w4", a: [0, 5000], b: [0, 0], thickness: 100 },
          { id: "w5", a: [6000, 0], b: [6000, 5000], thickness: 100 },
        ],
        openings: [
          {
            id: "d1",
            wallId: "w5",
            type: "door",
            offset: 2000,
            width: 900,
            height: 2100,
            swing: "in-left",
          },
          {
            id: "win1",
            wallId: "w1",
            type: "window",
            offset: 2500,
            width: 1500,
            height: 1200,
            sillHeight: 900,
          },
        ],
        rooms: [
          {
            id: "r1",
            type: "living",
            polygon: [
              [0, 0],
              [6000, 0],
              [6000, 5000],
              [0, 5000],
            ],
          },
          {
            id: "r2",
            type: "bedroom",
            polygon: [
              [6000, 0],
              [9000, 0],
              [9000, 5000],
              [6000, 5000],
            ],
          },
        ],
        items: [
          // 70 cm gap centred on x = 1500; 40 cm gap centred on x = 4500 (boxes span z 700–1700).
          box("gap70-left", 650),
          box("gap70-right", 2350),
          box("gap40-left", 3800),
          box("gap40-right", 5200),
          { id: "sofa", variantId: sofaVariantId, pos: [7500, 0, 4500], rotY: 180 },
        ],
      },
    ],
  };
}

const at = async (page: Page) => {
  const el = page.getByTestId("tour-view");
  return {
    x: Number(await el.getAttribute("data-x")),
    z: Number(await el.getAttribute("data-z")),
  };
};

/** Test hooks the tour view exposes on its container. */
const teleport = (page: Page, x: number, z: number, yawDeg = 0) =>
  page
    .getByTestId("tour-view")
    .evaluate(
      (el, a) => (el as HTMLElement & { __tour: Tour }).__tour.teleport(a[0]!, a[1]!, a[2]!),
      [x, z, yawDeg],
    );
const look = (page: Page, pitchDeg: number) =>
  page
    .getByTestId("tour-view")
    .evaluate((el, p) => (el as HTMLElement & { __tour: Tour }).__tour.look(p), pitchDeg);

/** Holds a key (auto-repeating) until `done` holds for the reported position, or `ms` passes. */
async function walk(
  page: Page,
  key: string,
  ms: number,
  done?: (p: { x: number; z: number }) => boolean,
) {
  await page.keyboard.down(key);
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (done && done(await at(page))) break;
    await page.waitForTimeout(100);
    // A held key auto-repeats on a real keyboard; that also restores it after a focus change
    // (the tour drops held keys on window blur so they never stick).
    await page.keyboard.down(key);
  }
  await page.keyboard.up(key);
  await page.waitForTimeout(200);
  return at(page);
}

test.describe("Sprint 12: virtual tour", () => {
  test("acceptance: walls and furniture block the person; a 70 cm gap passes, a 40 cm gap does not; doors, rooms, item card", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 300)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)));
    const email = uniqueEmail("tour");
    await signUpUi(page, email, "Tia Tourist");
    const headers = { Authorization: `Bearer ${await apiToken(request, email)}` };
    const sofa = (await (await request.get(`${API_URL}/v1/products/demo-oslo-3-seat-sofa`)).json())
      .variants[0].id as string;
    const home = await (
      await request.post(`${API_URL}/v1/homes`, { headers, data: { name: "Tour flat" } })
    ).json();
    const designId = home.designs[0].id as string;
    const current = await (
      await request.get(`${API_URL}/v1/designs/${designId}`, { headers })
    ).json();
    const put = await request.put(`${API_URL}/v1/designs/${designId}/scene`, {
      headers,
      data: { scene: tourScene(sofa), baseRevision: current.revision },
    });
    expect(put.ok()).toBe(true);

    // Start the tour from the editor.
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("start-tour").click();
    await expect(page).toHaveURL(new RegExp(`/en/planner/${designId}/tour$`));
    const view = page.getByTestId("tour-view");
    await expect(view).toHaveAttribute("data-x", /\d+/, { timeout: 30_000 });
    await expect(page.getByTestId("tour-minimap")).toBeVisible();
    // Starts in the first room, standing free.
    const start = await at(page);
    expect(start.x).toBeLessThan(6000);

    // 70 cm gap: walks through (towards −Z) to the far side of the boxes.
    await teleport(page, 1500, 3200, 0);
    const through = await walk(page, "w", 15_000, (p) => p.z < 600);
    expect(through.z).toBeLessThan(650);
    expect(Math.abs(through.x - 1500)).toBeLessThan(150);

    // 40 cm gap: blocked at the boxes' front (z = 1700).
    await teleport(page, 4500, 3200, 0);
    const blocked = await walk(page, "w", 5_000);
    expect(blocked.z).toBeGreaterThan(1700);
    expect(blocked.z).toBeLessThan(2100);

    // Walls: facing +Z, the person stops at the wall face (z = 4950) minus their radius.
    await teleport(page, 1500, 3200, 180);
    const wall = await walk(page, "w", 4_000);
    expect(wall.z).toBeLessThanOrEqual(4720);
    expect(wall.z).toBeGreaterThan(4500);

    // Through the door into the bedroom (facing −X from the bedroom side… then back).
    await teleport(page, 7500, 2450, 90);
    const door = await walk(page, "w", 20_000, (p) => p.x < 5600);
    const diag = await view.evaluate((el) => ({ ...(el as HTMLElement).dataset }));
    expect(door.x, JSON.stringify({ diag, errors })).toBeLessThan(5600);

    // Teleport points per room.
    await page.getByTestId("teleport-r2").click();
    await expect.poll(async () => (await at(page)).x).toBeGreaterThan(6000);

    // Click the sofa: its product card, with the price, adds to the cart.
    await teleport(page, 7500, 2400, 180);
    await look(page, -20);
    await page.waitForTimeout(600);
    const box = (await view.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const card = page.getByTestId("tour-item-card");
    await expect(card).toContainText("Oslo 3-seat sofa");
    await expect(card.getByTestId("tour-item-price")).toHaveText("AED 3,200.00");
    await card.getByTestId("tour-add-to-cart").click();
    await expect(card.getByTestId("tour-added")).toBeVisible();

    // Third person, night lighting, screenshot.
    await page.getByTestId("tour-mode-third").click();
    await expect(view).toHaveAttribute("data-mode", "third");
    await page.getByTestId("tour-light-night").click();
    await expect(view).toHaveAttribute("data-light", "night");
    const download = page.waitForEvent("download");
    await page.getByTestId("tour-screenshot").click();
    expect((await download).suggestedFilename()).toMatch(/\.png$/);

    // A shared link opens the tour without signing in.
    const share = await (
      await request.post(`${API_URL}/v1/designs/${designId}/share`, { headers })
    ).json();
    const guest = await page.context().browser()!.newContext();
    const guestPage = await guest.newPage();
    await guestPage.goto(`/en/s/${share.token}/tour`);
    await expect(guestPage.getByTestId("tour-view")).toHaveAttribute("data-x", /\d+/, {
      timeout: 30_000,
    });
    await guest.close();

    // Touch: the joystick walks forward.
    await page.goto(`/en/planner/${designId}/tour?touch=1`);
    await expect(view).toHaveAttribute("data-x", /\d+/, { timeout: 30_000 });
    const stick = page.getByTestId("tour-joystick");
    await expect(stick).toBeVisible();
    await teleport(page, 1500, 3200, 0);
    await page.waitForTimeout(300);
    const before = await at(page);
    const s = (await stick.boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2 - 45, { steps: 4 });
    await page.waitForTimeout(1500);
    await page.mouse.up();
    await page.waitForTimeout(200);
    expect((await at(page)).z).toBeLessThan(before.z - 500);
  });
});
