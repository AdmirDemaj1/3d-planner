import { type APIRequestContext, expect, test } from "@playwright/test";
import { API_URL, apiToken, signUpUi, uniqueEmail } from "./helpers";

type Headers = Record<string, string>;

async function demoVariant(request: APIRequestContext, slug: string) {
  return (await (await request.get(`${API_URL}/v1/products/${slug}`)).json()).variants[0]
    .id as string;
}

/** A home from a sample plan, furnished with demo products at each room's corners and centre. */
async function furnishedSample(
  request: APIRequestContext,
  headers: Headers,
  sample: string,
): Promise<{ designId: string; rooms: number; items: number }> {
  const home = await (
    await request.post(`${API_URL}/v1/homes`, {
      headers,
      data: { name: "Load test flat", sampleSlug: sample },
    })
  ).json();
  const designId = home.designs[0].id as string;
  const d = await (await request.get(`${API_URL}/v1/designs/${designId}`, { headers })).json();
  const slugs = [
    "demo-oslo-3-seat-sofa",
    "demo-oak-round-coffee-table",
    "demo-arc-floor-lamp",
    "demo-oslo-double-bed",
    "demo-oak-bedside-table",
    "demo-oslo-oak-desk",
  ];
  const variants = await Promise.all(slugs.map((s) => demoVariant(request, s)));
  const floor = d.scene.floors[0];
  let n = 0;
  for (const room of floor.rooms as { polygon: [number, number][] }[]) {
    const xs = room.polygon.map((p) => p[0]);
    const zs = room.polygon.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const offsets: [number, number][] = [
      [0, 0],
      [-600, -600],
      [600, 600],
      [-600, 600],
    ];
    for (const [dx, dz] of offsets) {
      floor.items.push({
        id: `load${n}`,
        variantId: variants[n % variants.length],
        pos: [Math.round(cx + dx), 0, Math.round(cz + dz)],
        rotY: 0,
      });
      n++;
    }
  }
  const put = await request.put(`${API_URL}/v1/designs/${designId}/scene`, {
    headers,
    data: { scene: d.scene, baseRevision: d.revision },
  });
  expect(put.ok()).toBe(true);
  return { designId, rooms: floor.rooms.length, items: n };
}

test.describe("Sprint 13: realism, performance and sharing", () => {
  test("acceptance: a 3-room design loads in under 6 s on 4G; shared links and their previews open without signing in", async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(120_000);
    const email = uniqueEmail("share");
    await signUpUi(page, email, "Sam Sharer");
    const headers = { Authorization: `Bearer ${await apiToken(request, email)}` };
    const { designId, rooms, items } = await furnishedSample(
      request,
      headers,
      "two-bedroom-compact",
    );
    expect(rooms).toBeGreaterThanOrEqual(3);
    const { token } = await (
      await request.post(`${API_URL}/v1/designs/${designId}/share`, { headers })
    ).json();

    // A visitor with an empty cache, on a throttled 4G connection (9 Mbps down, 1.5 up, 150 ms).
    const guest = await browser.newContext();
    const visitor = await guest.newPage();
    const cdp = await guest.newCDPSession(visitor);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (9 * 1024 * 1024) / 8,
      uploadThroughput: (1.5 * 1024 * 1024) / 8,
    });
    await visitor.goto(`/en/s/${token}`);
    const view3d = visitor.getByTestId("plan-3d");
    await expect(view3d).toHaveAttribute("data-ready", "1", { timeout: 20_000 });
    const loadMs = Number(await view3d.getAttribute("data-ready-ms"));
    test.info().annotations.push({
      type: "load",
      description: `${rooms} rooms, ${items} items: 3D ready ${loadMs} ms after navigation (4G)`,
    });
    expect(loadMs).toBeLessThan(6000);

    // Open Graph preview: title, description and a PNG of the plan.
    const ogImage = await visitor.locator('meta[property="og:image"]').getAttribute("content");
    expect(ogImage).toContain(`/s/${token}/opengraph-image`);
    await expect(visitor.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      /Load test flat/,
    );
    const png = await request.get(new URL(ogImage!).pathname + new URL(ogImage!).search);
    expect(png.status()).toBe(200);
    expect(png.headers()["content-type"]).toBe("image/png");
    expect((await png.body()).length).toBeGreaterThan(5_000);

    // The shared tour opens without signing in, too.
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await visitor.goto(`/en/s/${token}/tour`);
    await expect(visitor.getByTestId("tour-view")).toHaveAttribute("data-x", /\d+/, {
      timeout: 30_000,
    });

    // "Copy to my homes" asks a visitor to sign in first.
    await visitor.goto(`/en/s/${token}`);
    await visitor.getByTestId("copy-shared").click();
    await expect(visitor).toHaveURL(/\/en\/sign-in\?next=/);
    await guest.close();

    // A signed-in shopper copies it into their own homes and lands in the editor of the copy.
    await page.goto(`/en/s/${token}`);
    await page.getByTestId("copy-shared").click();
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);
    expect(page.url()).not.toContain(designId);
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText(`${items} items`);
  });

  test("design history: preview and restore an earlier version; duplicate a design", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const email = uniqueEmail("history");
    await signUpUi(page, email, "Hal History");
    const headers = { Authorization: `Bearer ${await apiToken(request, email)}` };
    const { designId, items } = await furnishedSample(request, headers, "one-bedroom-compact");

    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText(`${items} items`);

    // History: the furnished version (current) and the empty plan it was created from.
    await page.getByTestId("open-history").click();
    const versions = page.getByTestId("history-version");
    await expect(versions).toHaveCount(2);
    await expect(versions.first()).toContainText(`${items} items`);
    await expect(versions.last()).toContainText("Created");

    // Preview shows the old plan read-only; nothing is saved.
    await versions.last().getByTestId("history-preview").click();
    await expect(versions.last().getByTestId("history-preview")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    let saved = await (await request.get(`${API_URL}/v1/designs/${designId}`, { headers })).json();
    expect(saved.scene.floors[0].items).toHaveLength(items);

    // Restore it: the design is empty again, and the furnished state stays in the history.
    page.once("dialog", (d) => void d.accept());
    await versions.last().getByTestId("history-restore").click();
    await expect(versions).toHaveCount(4);
    await expect(versions.nth(0)).toContainText("Restored");
    await expect(versions.nth(1)).toContainText("Before a restore");
    saved = await (await request.get(`${API_URL}/v1/designs/${designId}`, { headers })).json();
    expect(saved.scene.floors[0].items).toHaveLength(0);
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("0 items");

    // Duplicate: a new design opens in the same home.
    await page.getByTestId("duplicate-design").click();
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);
    await expect.poll(() => page.url()).not.toContain(designId);
    const home = await (
      await request.get(`${API_URL}/v1/homes/${saved.homeId}`, { headers })
    ).json();
    expect(home.designs.map((d: { name: string }) => d.name)).toEqual([
      "Main design",
      "Main design (copy)",
    ]);
  });

  test("saved favourites: heart a product, see it on the account page, remove it", async ({
    page,
  }) => {
    // Signed out: the heart asks to sign in.
    await page.goto("/en/p/demo-oslo-3-seat-sofa");
    await page.getByTestId("favourite-toggle").first().click();
    await expect(page).toHaveURL(/\/en\/sign-in\?next=/);

    await signUpUi(page, uniqueEmail("fav"), "Fay Favourite");
    await page.goto("/en/p/demo-oslo-3-seat-sofa");
    const heart = page.getByTestId("favourite-toggle").first();
    await expect(heart).toHaveAttribute("aria-pressed", "false");
    await heart.click();
    await expect(heart).toHaveAttribute("aria-pressed", "true");

    await page.goto("/en/account");
    const saved = page.getByTestId("favourite-card");
    await expect(saved).toHaveCount(1);
    await expect(saved).toContainText("Oslo 3-seat sofa");
    await saved.getByTestId("favourite-toggle").click();
    await expect(saved).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("favourites")).toContainText("Nothing saved yet");
  });
});
