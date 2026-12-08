import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, API_URL, apiToken, signInUi } from "./helpers";

const fixture = (name: string) => ({
  name,
  mimeType: "model/gltf-binary",
  buffer: readFileSync(new URL(`../fixtures/${name}`, import.meta.url)),
});

test.describe("Sprint 2: catalog and 3D asset pipeline", () => {
  test("admin creates a sofa; a correct model is approved and shown at true size; a 10% scaled model is rejected", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    const title = `Oslo sofa ${Date.now()}`;
    const sku = `OSLO-${Date.now()}`;

    await signInUi(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto("/en/admin/products/new");
    await page.getByLabel("Category").selectOption({ label: "Sofas & armchairs" });
    await page.getByLabel("Title (English)").fill(title);
    await page.getByLabel("Title (Arabic)").fill("كنبة أوسلو");
    await page.getByLabel("Style tags").fill("Scandinavian, minimal");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

    // Add a 200 × 90 × 85 cm variant (dimensions are entered in mm).
    const form = page.getByTestId("variant-new-form");
    await form.getByLabel("SKU").fill(sku);
    await form.getByLabel("Variant name (English)").fill("Grey");
    await form.getByLabel("Price (AED)").fill("2999");
    await form.getByLabel("Stock").fill("5");
    await form.getByLabel("Width W (mm)").fill("2000");
    await form.getByLabel("Depth D (mm)").fill("900");
    await form.getByLabel("Height H (mm)").fill("850");
    await form.getByRole("button", { name: "Add variant" }).click();

    const panel = page.getByTestId("variant-panel");
    await expect(panel.getByTestId("variant-dimensions")).toHaveText("200 cm × 90 cm × 85 cm");
    // Before any model: a dimension-accurate placeholder with the overlay.
    await expect(panel.getByTestId("dim-width")).toHaveText("W 200 cm");

    // 1. Correct model → approved, optimised under 5 MB, overlay shows the exact size.
    await panel.getByLabel("Upload 3D model").setInputFiles(fixture("sofa-2000x900x850.glb"));
    await expect(panel.getByTestId("asset-status-badge")).toHaveText("Approved", {
      timeout: 45_000,
    });
    await expect(panel.getByText("Measured: 2000 × 900 × 850 mm")).toBeVisible();
    await expect(panel.getByTestId("dim-width")).toHaveText("W 200 cm");
    await expect(panel.getByTestId("dim-depth")).toHaveText("D 90 cm");
    await expect(panel.getByTestId("dim-height")).toHaveText("H 85 cm");

    // The served LOD0 is a real, small GLB.
    const token = await apiToken(request, ADMIN_EMAIL, ADMIN_PASSWORD);
    const list = await request.get(`${API_URL}/v1/admin/products`, {
      params: { q: sku },
      headers: { Authorization: `Bearer ${token}` },
    });
    const productId = (await list.json()).items[0].id as string;
    const product = await (
      await request.get(`${API_URL}/v1/admin/products/${productId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    const active = product.variants[0].activeAsset;
    expect(active.optimizedBytes).toBeLessThan(5 * 1024 * 1024);
    const glb = await request.get(`${API_URL}${active.lodUrls[0]}`);
    expect(glb.status()).toBe(200);
    expect((await glb.body()).subarray(0, 4).toString("latin1")).toBe("glTF");

    // 2. Model scaled 10% too large → rejected with a clear message; the approved model stays.
    await panel.getByLabel("Upload 3D model").setInputFiles(fixture("sofa-10pct-too-large.glb"));
    await expect(panel.getByTestId("asset-status-badge")).toHaveText("Rejected", {
      timeout: 45_000,
    });
    await expect(panel.getByTestId("asset-error")).toContainText(
      "width is 2200 mm, declared 2000 mm (+10.0%)",
    );
    await expect(panel.getByTestId("asset-error")).toContainText(
      "uniformly larger than declared by 10.0%",
    );
    await expect(panel.getByText("The previous approved model stays active")).toBeVisible();

    // 3. Publish.
    await page.getByLabel("Status", { exact: true }).selectOption("published");
    await expect(page.getByTestId("product-status").first()).toHaveText("Published");
  });

  test("categories come from the API in both languages", async ({ request }) => {
    const res = await request.get(`${API_URL}/v1/categories`);
    const categories = (await res.json()) as { slug: string; nameAr: string }[];
    expect(categories).toHaveLength(21);
    expect(categories.find((c) => c.slug === "lighting")?.nameAr).toBe("الإضاءة");
  });
});
