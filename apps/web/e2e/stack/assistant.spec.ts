import { type APIRequestContext, type Page, expect, test } from "@playwright/test";
import { API_URL, apiToken, mmToPage2d, signUpUi, uniqueEmail } from "./helpers";

const aed = (text: string | null) => Number((text ?? "").replace(/[^\d.]/g, ""));

/** Variant id of a demo catalog product (seeded in the stack). */
async function demoVariant(request: APIRequestContext, slug: string): Promise<string> {
  const res = await request.get(`${API_URL}/v1/products/${slug}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).variants[0].id as string;
}

/** A 5 × 4 m living room with a leather sofa and a marble coffee table, saved on a new design. */
async function furnishedDesign(
  page: Page,
  request: APIRequestContext,
): Promise<{ designId: string; headers: Record<string, string> }> {
  const email = uniqueEmail("assistant");
  await signUpUi(page, email, "Ari Assistant");
  const headers = { Authorization: `Bearer ${await apiToken(request, email)}` };
  const sofa = await demoVariant(request, "demo-hudson-leather-sofa");
  const table = await demoVariant(request, "demo-marble-coffee-table");
  const home = await (
    await request.post(`${API_URL}/v1/homes`, { headers, data: { name: "Chat flat" } })
  ).json();
  const designId = home.designs[0].id as string;
  const current = await (
    await request.get(`${API_URL}/v1/designs/${designId}`, { headers })
  ).json();
  const pts: [number, number][] = [
    [0, 0],
    [5000, 0],
    [5000, 4000],
    [0, 4000],
  ];
  const scene = {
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
          {
            id: "win1",
            wallId: "w2",
            type: "window",
            offset: 1400,
            width: 1200,
            height: 1200,
            sillHeight: 900,
          },
        ],
        rooms: [{ id: "r1", type: "living", polygon: pts, floorMaterial: "oak" }],
        items: [
          { id: "sofa", variantId: sofa, pos: [2500, 0, 3490], rotY: 180, wallId: null },
          { id: "table", variantId: table, pos: [2500, 0, 2400], rotY: 0, wallId: null },
        ],
      },
    ],
  };
  const put = await request.put(`${API_URL}/v1/designs/${designId}/scene`, {
    headers,
    data: { scene, baseRevision: current.revision },
  });
  expect(put.ok()).toBe(true);
  return { designId, headers };
}

async function savedItemCount(
  request: APIRequestContext,
  designId: string,
  headers: Record<string, string>,
): Promise<number> {
  const d = await (await request.get(`${API_URL}/v1/designs/${designId}`, { headers })).json();
  return d.scene.floors[0].items.length as number;
}

test.describe("Sprint 11: AI assistant and recommendations", () => {
  test("acceptance: a chat change is previewed and applied only when the shopper confirms", async ({
    page,
    request,
  }) => {
    // The assistant calls Claude (when a key is configured).
    test.setTimeout(240_000);
    const { designId, headers } = await furnishedDesign(page, request);
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("view-2d").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();

    await page.getByTestId("tab-assistant").click();
    await page.getByTestId("chat-input").fill("Add a plant");
    await page.getByTestId("chat-input").press("Enter");
    await expect(page.getByTestId("chat-user")).toHaveText("Add a plant");

    const proposal = page.getByTestId("chat-proposal").last();
    await expect(proposal).toBeVisible({ timeout: 120_000 });
    await expect(proposal.getByTestId("chat-op")).toHaveCount(1);
    await expect(proposal.getByTestId("chat-op")).toContainText(/fig|monstera/i);
    await expect(page.getByTestId("preview-note")).toBeVisible();

    // Rule 5: nothing has changed yet, in the editor or on the server.
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("2 items");
    expect(await savedItemCount(request, designId, headers)).toBe(2);

    // Back to the chat: the proposal is still open; apply it.
    await page.getByTestId("tab-assistant").click();
    await expect(page.getByTestId("preview-note")).toBeVisible();
    await proposal.getByTestId("chat-apply").click();
    await expect(proposal.getByTestId("chat-decision")).toContainText("Applied");
    await expect(page.getByTestId("preview-note")).toHaveCount(0);
    await expect
      .poll(() => savedItemCount(request, designId, headers), { timeout: 15_000 })
      .toBe(3);

    // A discarded proposal changes nothing; undo still reverts the applied one in one step.
    await page.getByTestId("chat-input").fill("Remove the coffee table");
    await page.getByTestId("chat-input").press("Enter");
    const second = page.getByTestId("chat-proposal").last();
    await expect(second.getByTestId("chat-discard")).toBeVisible({ timeout: 120_000 });
    await second.getByTestId("chat-discard").click();
    await expect(second.getByTestId("chat-decision")).toContainText("Not applied");
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("3 items");
    await page.getByTestId("undo").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("2 items");
  });

  test("acceptance: cheaper alternatives, complete the look and what fits here respect free space", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const { designId } = await furnishedDesign(page, request);
    await page.goto(`/en/planner/${designId}`);
    await page.getByTestId("view-2d").click();
    await expect(page.getByTestId("plan-canvas")).toBeVisible();
    await page.getByTestId("tab-summary").click();
    const before = aed(await page.getByTestId("design-total").textContent());
    expect(before).toBe(7800);

    // Select the sofa → "Cheaper" → swap: the total drops.
    await page.getByTestId("tab-plan").click();
    const sofaAt = await mmToPage2d(page, 2500, 3490);
    await page.mouse.click(sofaAt.x, sofaAt.y);
    await expect(page.getByTestId("item-properties")).toContainText("Hudson leather sofa");
    await page.getByTestId("chip-cheaper").click();
    const cheaper = page.getByTestId("alternatives").getByTestId("rec-item");
    await expect(cheaper.first()).toBeVisible();
    await cheaper.first().getByRole("button", { name: "Swap" }).click();
    await expect(page.getByTestId("item-properties")).not.toContainText("Hudson leather sofa");
    await page.getByTestId("tab-summary").click();
    const afterSwap = aed(await page.getByTestId("design-total").textContent());
    expect(afterSwap).toBeLessThan(before);

    // Complete the look: kinds the living room lacks; adding one adds an item.
    const look = page.getByTestId("complete-look");
    await look.getByRole("button", { name: "Suggest" }).click();
    await expect(look.getByTestId("look-group").first()).toBeVisible({ timeout: 15_000 });
    await look
      .getByTestId("look-group")
      .first()
      .getByRole("button", { name: "Add" })
      .first()
      .click();
    // The new piece is selected (plan tab); the summary counts it.
    await expect(page.getByTestId("item-properties")).toBeVisible();
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("3 items");

    // What fits here: drag over the free left side of the room; every suggestion fits there.
    await page.getByTestId("tab-plan").click();
    await page.getByTestId("tool-fits").click();
    const from = await mmToPage2d(page, 250, 1200);
    const to = await mmToPage2d(page, 1350, 2600);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    const fits = page.getByTestId("fits-here");
    await expect(fits).toBeVisible();
    const suggestions = fits.getByTestId("rec-item");
    await expect(suggestions.first()).toBeVisible({ timeout: 15_000 });
    await suggestions.first().getByRole("button", { name: "Add" }).click();
    await expect(fits).toHaveCount(0);
    await page.getByTestId("tab-summary").click();
    await expect(page.getByTestId("design-item-count")).toHaveText("4 items");
    // The added piece fits: no fit warnings anywhere in the design.
    await expect(page.getByTestId("fit-summary")).toHaveCount(0);
  });
});
