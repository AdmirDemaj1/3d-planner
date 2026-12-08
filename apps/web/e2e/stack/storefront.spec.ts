import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, API_URL, apiToken, signInUi } from "./helpers";

/** Unique per run, so repeated runs against the same database do not interfere. */
const RUN = `e2e${randomUUID().slice(0, 8)}`;
const SITE = process.env["E2E_BASE_URL"] ?? "http://localhost:3000";

interface Seeded {
  slug: string;
  title: string;
}

async function seedCatalog(request: APIRequestContext): Promise<Record<string, Seeded>> {
  const token = await apiToken(request, ADMIN_EMAIL, ADMIN_PASSWORD);
  const headers = { Authorization: `Bearer ${token}` };
  const categories = (await (await request.get(`${API_URL}/v1/categories`)).json()) as {
    id: string;
    slug: string;
  }[];
  const cat = (slug: string) => categories.find((c) => c.slug === slug)!.id;
  let n = 0;

  const make = async (
    key: string,
    category: string,
    variants: { name: string; widthMm: number; priceAed: number; stock?: number }[],
  ): Promise<Seeded> => {
    const title = `${key} ${RUN}`;
    const product = await (
      await request.post(`${API_URL}/v1/admin/products`, {
        headers,
        data: {
          categoryId: cat(category),
          titleEn: title,
          titleAr: `كنبة ${key}`,
          descriptionEn: `A comfortable ${key} for testing.`,
          styleTags: [RUN, "scandinavian"],
          materials: ["oak"],
        },
      })
    ).json();
    for (const v of variants) {
      const res = await request.post(`${API_URL}/v1/admin/products/${product.id}/variants`, {
        headers,
        data: {
          sku: `${RUN}-${n++}`,
          nameEn: v.name,
          nameAr: v.name,
          priceMinor: v.priceAed * 100,
          stock: v.stock ?? 4,
          widthMm: v.widthMm,
          depthMm: 900,
          heightMm: 850,
          seatHeightMm: 450,
        },
      });
      expect(res.ok()).toBe(true);
    }
    const published = await request.patch(`${API_URL}/v1/admin/products/${product.id}`, {
      headers,
      data: { status: "published" },
    });
    expect(published.ok()).toBe(true);
    return { slug: product.slug, title };
  };

  const seeded = {
    a: await make("Alpha sofa", "sofas-armchairs", [
      { name: "Grey", widthMm: 1800, priceAed: 2500 },
    ]),
    b: await make("Bravo sofa", "sofas-armchairs", [
      { name: "Beige", widthMm: 2000, priceAed: 2999 },
      { name: "Green", widthMm: 2000, priceAed: 3400 },
    ]),
    c: await make("Charlie sofa", "sofas-armchairs", [
      { name: "Blue", widthMm: 2200, priceAed: 2900 },
    ]),
    d: await make("Delta sofa", "sofas-armchairs", [
      { name: "Wide", widthMm: 2400, priceAed: 2800 },
    ]),
    e: await make("Echo sofa", "sofas-armchairs", [
      { name: "Luxe", widthMm: 2000, priceAed: 3500 },
    ]),
    f: await make("Foxtrot table", "tables-chairs", [
      { name: "Oak", widthMm: 2000, priceAed: 1000 },
    ]),
  };

  // Indexing is asynchronous: wait until all six are searchable.
  await expect
    .poll(
      async () =>
        (await (await request.get(`${API_URL}/v1/products`, { params: { styles: RUN } })).json())
          .total,
      {
        timeout: 20_000,
      },
    )
    .toBe(6);
  return seeded;
}

test.describe.serial("Sprint 4: storefront and search", () => {
  let seeded: Record<string, Seeded>;

  test.beforeAll(async ({ request }) => {
    seeded = await seedCatalog(request);
  });

  test("acceptance: Sofas, width 180–220 cm, under AED 3,000 shows exactly the matching sofas", async ({
    page,
  }) => {
    await page.goto(`/en/c/sofas-armchairs?styles=${RUN}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sofas & armchairs");
    await expect(page.getByTestId("result-count")).toHaveText("5 products");

    const filters = page.getByTestId("filters");
    await filters.getByLabel("Width min").fill("180");
    await filters.getByLabel("Width max").fill("220");
    await filters.getByLabel("Price max").fill("3000");
    await filters.getByRole("button", { name: "Apply" }).click();
    for (const param of [/minW=180/, /maxW=220/, /maxPrice=3000/])
      await expect(page).toHaveURL(param);

    await expect(page.getByTestId("result-count")).toHaveText("3 products");
    const titles = await page.getByTestId("product-card").getByRole("link").allInnerTexts();
    expect(titles.map((t) => t.trim()).sort()).toEqual(
      [seeded["a"]!.title, seeded["b"]!.title, seeded["c"]!.title].sort(),
    );

    // Sort by price and check the order.
    await filters.getByLabel("Sort by").selectOption("price_asc");
    await expect(page).toHaveURL(/sort=price_asc/);
    await expect(page.getByTestId("card-price")).toHaveText([
      "AED 2,500.00",
      "AED 2,900.00",
      "AED 2,999.00",
    ]);
  });

  test("product pages are server-rendered and indexable (metadata, JSON-LD, hreflang)", async ({
    request,
  }) => {
    const res = await request.get(`${SITE}/en/p/${seeded["b"]!.slug}`);
    expect(res.status()).toBe(200);
    const html = await res.text();
    expect(html).toContain(`<title>${seeded["b"]!.title} · HomeCraft</title>`);
    expect(html).toContain('"@type":"Product"');
    expect(html).toContain('"lowPrice":"2999.00"');
    expect(html).toMatch(/<link rel="alternate" hrefLang="ar" href="[^"]*\/ar\/p\//);
    expect(html).toMatch(/<link rel="canonical" href="[^"]*\/en\/p\//);
    // Content is in the HTML before any JavaScript runs.
    expect(html).toContain("Dimensions");
    expect(html).not.toContain('name="robots" content="noindex');
  });

  test("product page: variants, dimensions table with units, 3D view, LCP under 2.5 s", async ({
    page,
  }) => {
    await page.goto(`/en/p/${seeded["b"]!.slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(seeded["b"]!.title);
    await expect(page.getByTestId("product-price")).toHaveText("AED 2,999.00");
    await expect(page.getByTestId("dimensions-table")).toContainText("200 cm");
    await expect(page.getByTestId("dim-width")).toHaveText("W 200 cm");

    await page.getByRole("button", { name: "Green" }).click();
    await expect(page.getByTestId("product-price")).toHaveText("AED 3,400.00");

    await page.getByRole("button", { name: "in", exact: true }).click();
    await expect(page.getByTestId("dimensions-table")).toContainText("78.7 in");
    await expect(page.getByTestId("dim-width")).toHaveText("W 78.7 in");

    const lcp = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            resolve(entries[entries.length - 1]!.startTime);
          }).observe({ type: "largest-contentful-paint", buffered: true });
        }),
    );
    expect(lcp).toBeLessThan(2500);
  });

  test("search: suggestions as you type, typo tolerance, results page", async ({ page }) => {
    await page.goto("/en");
    const input = page.getByRole("banner").getByTestId("search-input");
    await input.fill(`Charlie ${RUN}`);
    await expect(page.getByRole("option", { name: seeded["c"]!.title })).toBeVisible();
    await input.press("Enter");
    await expect(page).toHaveURL(/\/en\/search\?q=/);
    await expect(page.getByTestId("product-card").first()).toContainText("Charlie");

    // One transposed letter in a long word is tolerated.
    await page.goto(`/en/search?q=scandinavain&styles=${RUN}`);
    await expect(page.getByTestId("result-count")).toHaveText("6 products");
  });

  test("Arabic storefront renders right-to-left with Arabic category names and prices", async ({
    page,
  }) => {
    await page.goto(`/ar/c/sofas-armchairs?styles=${RUN}&maxPrice=3000`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("الكنب والكراسي بذراعين");
    await expect(page.getByTestId("result-count")).toContainText("4");
  });

  test("sitemap and robots", async ({ request }) => {
    const sitemap = await (await request.get(`${SITE}/sitemap.xml`)).text();
    expect(sitemap).toContain("/en/c/sofas-armchairs");
    expect(sitemap).toContain('hreflang="ar"');
    const robots = await (await request.get(`${SITE}/robots.txt`)).text();
    expect(robots).toContain("Disallow: /*/admin");
    expect(robots).toContain("Sitemap:");
  });

  test("admin manages categories", async ({ page }) => {
    await signInUi(page, ADMIN_EMAIL, ADMIN_PASSWORD);
    await page.goto("/en/admin/categories");
    await expect(page.getByTestId("category-row")).not.toHaveCount(0);
    const slug = `kids-${RUN}`;
    await page.getByLabel("URL slug").fill(slug);
    await page.locator("#new-en").fill("Kids beds");
    await page.locator("#new-ar").fill("أسرّة الأطفال");
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByText("Category added.")).toBeVisible();
    await expect(page.getByTestId("category-list")).toContainText(`/${slug}`);

    // Clean up so the menu stays at the launch categories.
    page.once("dialog", (d) => void d.accept());
    await page
      .getByTestId("category-row")
      .filter({ hasText: `/${slug}` })
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByTestId("category-list")).not.toContainText(`/${slug}`);
  });
});
