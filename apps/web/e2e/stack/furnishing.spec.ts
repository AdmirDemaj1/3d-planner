import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, API_URL, apiToken, signUpUi, uniqueEmail } from "./helpers";

const RUN = `e2e${randomUUID().slice(0, 8)}`;

interface Seeded {
  variantId: string;
  slug: string;
  title: string;
}

async function seedProduct(
  request: APIRequestContext,
  token: string,
  opts: {
    title: string;
    category: string;
    priceAed: number;
    size: [number, number, number];
    stock?: number;
  },
): Promise<Seeded> {
  const headers = { Authorization: `Bearer ${token}` };
  const categories = (await (await request.get(`${API_URL}/v1/categories`)).json()) as {
    id: string;
    slug: string;
  }[];
  const product = await (
    await request.post(`${API_URL}/v1/admin/products`, {
      headers,
      data: {
        categoryId: categories.find((c) => c.slug === opts.category)!.id,
        titleEn: opts.title,
        titleAr: opts.title,
      },
    })
  ).json();
  // Returns the product with its variants.
  const withVariant = await (
    await request.post(`${API_URL}/v1/admin/products/${product.id}/variants`, {
      headers,
      data: {
        sku: `${RUN}-${randomUUID().slice(0, 8)}`,
        priceMinor: opts.priceAed * 100,
        stock: opts.stock ?? 50,
        widthMm: opts.size[0],
        depthMm: opts.size[1],
        heightMm: opts.size[2],
      },
    })
  ).json();
  const published = await request.patch(`${API_URL}/v1/admin/products/${product.id}`, {
    headers,
    data: { status: "published" },
  });
  expect(published.ok()).toBe(true);
  return {
    variantId: withVariant.variants[0].id as string,
    slug: product.slug as string,
    title: opts.title,
  };
}

let sofa: Seeded;
let table: Seeded;
let lamp: Seeded;
let rug: Seeded;

test.beforeAll(async ({ request }) => {
  const admin = await apiToken(request, ADMIN_EMAIL, ADMIN_PASSWORD);
  sofa = await seedProduct(request, admin, {
    title: `Furnish sofa ${RUN}`,
    category: "sofas-armchairs",
    priceAed: 1000,
    size: [2000, 900, 850],
  });
  table = await seedProduct(request, admin, {
    title: `Furnish table ${RUN}`,
    category: "tables-chairs",
    priceAed: 400,
    size: [1000, 600, 450],
  });
  lamp = await seedProduct(request, admin, {
    title: `Furnish stool ${RUN}`,
    category: "tables-chairs",
    priceAed: 250,
    size: [400, 400, 450],
  });
  rug = await seedProduct(request, admin, {
    title: `Furnish chair ${RUN}`,
    category: "tables-chairs",
    priceAed: 100,
    size: [500, 500, 800],
  });
});

/** A 5 × 4 m room (walls clockwise on screen) with a door on the top wall opening into the room. */
function roomScene(items: { variantId: string; pos: [number, number, number]; rotY?: number }[]) {
  const pts: [number, number][] = [
    [0, 0],
    [5000, 0],
    [5000, 4000],
    [0, 4000],
  ];
  return {
    schemaVersion: 1,
    units: "mm",
    floors: [
      {
        id: "f1",
        ceilingHeight: 2700,
        walls: pts.map((a, i) => ({ id: `w${i + 1}`, a, b: pts[(i + 1) % 4], thickness: 100 })),
        openings: [
          {
            id: "d1",
            wallId: "w1",
            type: "door",
            offset: 2000,
            width: 900,
            height: 2100,
            swing: "in-left",
          },
        ],
        rooms: [{ id: "r1", type: "living", polygon: pts, floorMaterial: "oak" }],
        items: items.map((it, i) => ({
          id: `i${i + 1}`,
          variantId: it.variantId,
          pos: it.pos,
          rotY: it.rotY ?? 0,
          wallId: null,
        })),
      },
    ],
  };
}

/** Signs a new shopper up, creates a blank home and stores `scene` on its design. Returns the design id. */
async function designWith(page: Page, request: APIRequestContext, scene: unknown): Promise<string> {
  const email = uniqueEmail("furnish");
  await signUpUi(page, email, "Fay Furnisher");
  const token = await apiToken(request, email);
  const headers = { Authorization: `Bearer ${token}` };
  const home = await (
    await request.post(`${API_URL}/v1/homes`, { headers, data: { name: "Furnished flat" } })
  ).json();
  const designId = home.designs[0].id as string;
  const current = await (
    await request.get(`${API_URL}/v1/designs/${designId}`, { headers })
  ).json();
  const put = await request.put(`${API_URL}/v1/designs/${designId}/scene`, {
    headers,
    data: { scene, baseRevision: current.revision },
  });
  expect(put.ok()).toBe(true);
  return designId;
}

async function mmToPage2d(page: Page, x: number, z: number): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId("plan-canvas");
  const box = (await canvas.boundingBox())!;
  const [scale, ox, oy] = await Promise.all(
    ["data-scale", "data-ox", "data-oy"].map(async (a) => Number(await canvas.getAttribute(a))),
  );
  return { x: box.x + ox! + x * scale!, y: box.y + oy! + z * scale! };
}

/** Projects a scene point (mm) to page pixels through the live 3D camera. */
async function mmToPage3d(
  page: Page,
  p: [number, number, number],
): Promise<{ x: number; y: number }> {
  const view = page.getByTestId("plan-3d");
  const box = (await view.boundingBox())!;
  const at = await view.evaluate(
    (el, mm) =>
      (el as HTMLElement & { __project: (v: number[]) => { x: number; y: number } }).__project(mm),
    p,
  );
  return { x: box.x + at.x, y: box.y + at.y };
}

test.describe("Sprint 7: 3D view and drag-and-drop furnishing", () => {
  test("acceptance: a 200 cm sofa measures exactly 200 cm in both views; add from the panel; drag in 2D", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const designId = await designWith(
      page,
      request,
      roomScene([{ variantId: sofa.variantId, pos: [2500, 0, 2000] }]),
    );
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("view-2d").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();

    // 2D measuring tool: click the sofa's two front corners (snaps to footprint corners).
    await page.getByTestId("tool-measure").click();
    for (const x of [1505, 3495]) {
      const p = await mmToPage2d(page, x, 2445);
      await page.mouse.click(p.x, p.y);
    }
    await expect(page.getByTestId("measure-2d")).toHaveText("200 cm");

    // 3D: same sofa, measured across its top front edge.
    await page.getByTestId("view-3d").click();
    await expect(page.getByTestId("plan-3d")).toBeVisible();
    await page.getByTestId("tool-measure").click();
    await expect(page.getByTestId("measure-3d")).toBeVisible();
    // Wait for the scene (catalog sizes + first frame) before projecting.
    await expect
      .poll(() =>
        page
          .getByTestId("plan-3d")
          .evaluate((el) => typeof (el as { __project?: unknown }).__project),
      )
      .toBe("function");
    await page.waitForTimeout(500);
    for (const x of [1530, 3470]) {
      const p = await mmToPage3d(page, [x, 850, 2420]);
      await page.mouse.click(p.x, p.y);
    }
    await expect(page.getByTestId("measure-3d")).toHaveText("200 cm");

    // Product panel: search, "Add" places the table in the room, summary totals update.
    await page.getByTestId("view-2d").click();
    await page.getByTestId("tool-select").click();
    await page.getByTestId("tab-products").click();
    await page.getByLabel("Search products").fill(table.title);
    const row = page.getByTestId("planner-product").filter({ hasText: table.title });
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: /^Add/ }).click();
    await expect(page.getByTestId("item-properties")).toContainText(table.title);
    await expect(page.getByTestId("item-dimensions")).toHaveText("100 cm × 60 cm × 45 cm");
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-total")).toHaveText("AED 1,400.00");
    await expect(page.getByTestId("design-item-count")).toHaveText("2 items");

    // Drag the sofa in 2D, rotate it with R, then undo both.
    const from = await mmToPage2d(page, 2500, 2420);
    const to = await mmToPage2d(page, 2500, 3420);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await page.getByTestId("tab-plan").click();
    await expect(page.getByTestId("item-properties")).toContainText(sofa.title);
    await page.keyboard.press("r");
    await expect(page.getByLabel("Rotation (°)")).toHaveValue("15");
    await page.getByTestId("undo").click();
    await expect(page.getByLabel("Rotation (°)")).toHaveValue("0");

    // Everything is saved and survives a reload.
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved", {
      timeout: 10_000,
    });
    await page.reload();
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-total")).toHaveText("AED 1,400.00");
  });

  test("acceptance: items overlapping a wall or blocking a door swing show warnings", async ({
    page,
    request,
  }) => {
    const designId = await designWith(
      page,
      request,
      roomScene([
        // Sofa pushed 300 mm into the right-hand wall.
        { variantId: sofa.variantId, pos: [4300, 0, 2000], rotY: 0 },
        // Table right inside the door (door spans x 2000–2900 on the top wall, swinging into the room).
        { variantId: table.variantId, pos: [2450, 0, 500] },
      ]),
    );
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("fit-summary")).toContainText("2 items need attention");

    await page.getByTestId("view-2d").click();
    await page.getByTestId("tab-plan").click();
    const sofaAt = await mmToPage2d(page, 4000, 2000);
    await page.mouse.click(sofaAt.x, sofaAt.y);
    await expect(page.getByTestId("item-warnings")).toContainText("Overlaps a wall");
    const tableAt = await mmToPage2d(page, 2450, 500);
    await page.mouse.click(tableAt.x, tableAt.y);
    await expect(page.getByTestId("item-warnings")).toContainText("Blocks a door swing");
  });

  test("acceptance: a 12-item design goes to the cart in one click with correct totals; share link opens without login", async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(90_000);
    const items = [sofa, table, lamp, rug].flatMap((p, k) =>
      [0, 1, 2].map((j) => ({
        variantId: p.variantId,
        pos: [600 + j * 1300, 0, 600 + k * 900] as [number, number, number],
      })),
    );
    expect(items).toHaveLength(12);
    const designId = await designWith(page, request, roomScene(items));
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("tab-summary").click();
    // 3 × (1,000 + 400 + 250 + 100) = 5,250
    await expect(page.getByTestId("design-total")).toHaveText("AED 5,250.00");
    await expect(page.getByTestId("design-item-count")).toHaveText("12 items");

    await page.getByTestId("add-design-to-cart").click();
    await expect(page.getByTestId("design-cart-result")).toContainText(
      "12 items added to your cart.",
    );
    await page.goto("/en/cart");
    await expect(page.getByTestId("cart-line")).toHaveCount(4);
    await expect(page.getByTestId("subtotal")).toHaveText("AED 5,250.00");

    // Share a read-only link; it opens in a fresh browser without signing in.
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("tab-summary").click();
    await page.getByTestId("share-design").click();
    const url = await page.getByTestId("share-url").inputValue();
    expect(url).toMatch(/\/en\/s\/[A-Za-z0-9_-]{16,}$/);
    const guest = await browser.newContext();
    const shared = await guest.newPage();
    await shared.goto(new URL(url).pathname);
    await expect(shared.getByTestId("editor-title")).toHaveText("Furnished flat");
    await expect(shared.getByTestId("plan-3d")).toBeVisible();
    await expect(shared.getByTestId("tool-wall")).toHaveCount(0);
    await shared.getByTestId("tab-summary").click();
    await expect(shared.getByTestId("design-total")).toHaveText("AED 5,250.00");
    await expect(shared.getByTestId("add-design-to-cart")).toHaveCount(0);
    await guest.close();

    // Stop sharing: the link no longer works.
    await page.getByRole("button", { name: "Stop sharing" }).click();
    await expect(page.getByTestId("share-design")).toBeVisible();
    const gone = await request.get(`${API_URL}/v1/shared/${url.split("/").pop()}`);
    expect(gone.status()).toBe(404);
  });

  test("50 items render in 3D and the FPS probe reports", async ({ page, request }) => {
    test.setTimeout(90_000);
    const items = Array.from({ length: 50 }, (_, i) => ({
      variantId: [table, lamp, rug][i % 3]!.variantId,
      pos: [400 + (i % 10) * 450, 0, 400 + Math.floor(i / 10) * 700] as [number, number, number],
    }));
    const designId = await designWith(page, request, roomScene(items));
    await page.goto(`/en/planner/${designId}?fps=1`);
    await page.getByTestId("view-3d").click();
    await expect(page.getByTestId("plan-3d")).toBeVisible();
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("50 items");
    // Headless Chromium renders with software GL, so the 60 fps target is checked by hand on real
    // hardware; here we only require that frames keep coming.
    await expect
      .poll(async () => Number(await page.getByTestId("plan-3d").getAttribute("data-fps")), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  });
});
