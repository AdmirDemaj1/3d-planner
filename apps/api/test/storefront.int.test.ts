import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFilter } from "../src/storefront/storefront.service.js";
import {
  type SignedIn,
  type TestContext,
  createAdmin,
  createTestApp,
  register,
} from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });

describe("storefront search and product pages (integration, real Postgres + Meilisearch)", () => {
  let ctx: TestContext;
  let admin: SignedIn;
  /** Unique style tag isolating this run's products in the shared index. */
  const run = `run${randomUUID().slice(0, 8)}`;
  const ids: Record<string, string> = {};
  let n = 0;

  async function categoryId(slug: string): Promise<string> {
    const res = await ctx.http.get("/v1/categories").expect(200);
    return res.body.find((c: { slug: string }) => c.slug === slug).id;
  }

  async function seed(
    key: string,
    category: string,
    variants: { widthMm: number; priceAed: number; stock?: number; colour?: string }[],
    publish = true,
  ) {
    const product = await ctx.http
      .post("/v1/admin/products")
      .set(auth(admin))
      .send({
        categoryId: await categoryId(category),
        titleEn: `${key} ${run}`,
        titleAr: `منتج ${key}`,
        styleTags: [run, "scandinavian"],
        materials: ["oak"],
      })
      .expect(201);
    for (const v of variants) {
      await ctx.http
        .post(`/v1/admin/products/${product.body.id}/variants`)
        .set(auth(admin))
        .send({
          sku: `${run}-${n++}`,
          priceMinor: v.priceAed * 100,
          stock: v.stock ?? 3,
          widthMm: v.widthMm,
          depthMm: 900,
          heightMm: 850,
          ...(v.colour ? { colour: v.colour } : {}),
        })
        .expect(201);
    }
    if (publish) {
      await ctx.http
        .patch(`/v1/admin/products/${product.body.id}`)
        .set(auth(admin))
        .send({ status: "published" })
        .expect(200);
    }
    ids[key] = product.body.id;
    return product.body as { id: string; slug: string };
  }

  const search = async (query: Record<string, string | number | boolean>) => {
    const res = await ctx.http
      .get("/v1/products")
      .query({ styles: run, pageSize: 48, ...query })
      .expect(200);
    return res.body as {
      items: { productId: string; priceMinor: number; widthMm: number }[];
      total: number;
      facets: { colours: { value: string; count: number }[]; categories: { value: string }[] };
      priceRange: { min: number; max: number } | null;
    };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await createAdmin(ctx);
    await seed("sofa-180-2500", "sofas-armchairs", [
      { widthMm: 1800, priceAed: 2500, colour: "Grey" },
    ]);
    await seed("sofa-200-2999", "sofas-armchairs", [
      { widthMm: 2000, priceAed: 2999, colour: "Beige" },
    ]);
    await seed("sofa-220-2900", "sofas-armchairs", [{ widthMm: 2200, priceAed: 2900, stock: 0 }]);
    await seed("sofa-240-2800", "sofas-armchairs", [{ widthMm: 2400, priceAed: 2800 }]);
    await seed("sofa-200-3500", "sofas-armchairs", [{ widthMm: 2000, priceAed: 3500 }]);
    // Two variants, neither of which satisfies both conditions on its own.
    await seed("sofa-split", "sofas-armchairs", [
      { widthMm: 2600, priceAed: 2500 },
      { widthMm: 2000, priceAed: 3200 },
    ]);
    await seed("table-200-1000", "tables-chairs", [{ widthMm: 2000, priceAed: 1000 }]);
    await seed("sofa-draft", "sofas-armchairs", [{ widthMm: 2000, priceAed: 2000 }], false);
    await ctx.search.settle();
  }, 120_000);

  afterAll(async () => {
    await ctx.app.close();
  });

  it("Sprint 4 acceptance: Sofas, width 180–220 cm, under AED 3,000 returns exactly the matching sofas", async () => {
    const res = await search({
      category: "sofas-armchairs",
      minWidthMm: 1800,
      maxWidthMm: 2200,
      maxPriceMinor: 300_000,
      sort: "price_asc",
    });
    expect(res.items.map((i) => i.productId)).toEqual([
      ids["sofa-180-2500"],
      ids["sofa-220-2900"],
      ids["sofa-200-2999"],
    ]);
    expect(res.total).toBe(3);
  });

  it("evaluates all filters on the same variant (no mixing of one variant's width and another's price)", async () => {
    const res = await search({ minWidthMm: 1800, maxWidthMm: 2200, maxPriceMinor: 300_000 });
    expect(res.items.map((i) => i.productId)).not.toContain(ids["sofa-split"]);
    const wide = await search({ minWidthMm: 2500 });
    expect(wide.items.map((i) => i.productId)).toEqual([ids["sofa-split"]]);
    expect(wide.items[0]!.widthMm).toBe(2600);
  });

  it("never returns unpublished products", async () => {
    const res = await search({});
    expect(res.items.map((i) => i.productId)).not.toContain(ids["sofa-draft"]);
    expect(res.total).toBe(7);
  });

  it("filters by stock and colour, and returns facets and the price range", async () => {
    const inStock = await search({ category: "sofas-armchairs", inStock: true });
    expect(inStock.items.map((i) => i.productId)).not.toContain(ids["sofa-220-2900"]);

    const grey = await search({ colours: "grey" });
    expect(grey.items.map((i) => i.productId)).toEqual([ids["sofa-180-2500"]]);

    const all = await search({});
    expect(all.facets.colours).toEqual(
      expect.arrayContaining([
        { value: "grey", count: 1 },
        { value: "beige", count: 1 },
      ]),
    );
    expect(all.facets.categories.map((c) => c.value).sort()).toEqual([
      "sofas-armchairs",
      "tables-chairs",
    ]);
    expect(all.priceRange).toEqual({ min: 100_000, max: 350_000 });
  });

  it("is typo tolerant and suggests products as you type", async () => {
    // One transposed letter in a word of 5+ letters is tolerated ("scandinavain" → "scandinavian").
    const typo = await ctx.http
      .get("/v1/products")
      .query({ q: "scandinavain", styles: run })
      .expect(200);
    expect(typo.body.total).toBe(7);

    const suggest = await ctx.http.get("/v1/products/suggest").query({ q: run }).expect(200);
    expect(suggest.body.length).toBeGreaterThan(0);
    expect(suggest.body.length).toBeLessThanOrEqual(6);
    expect(suggest.body[0]).toHaveProperty("slug");
  });

  it("removes products from search when they are unpublished, and re-indexes changes", async () => {
    await ctx.http
      .patch(`/v1/admin/products/${ids["sofa-240-2800"]}`)
      .set(auth(admin))
      .send({ status: "archived" })
      .expect(200);
    await ctx.search.settle();
    expect((await search({})).items.map((i) => i.productId)).not.toContain(ids["sofa-240-2800"]);
  });

  it("serves published product pages by slug, with variants and cache headers; drafts are 404", async () => {
    const list = await ctx.http
      .get(`/v1/admin/products/${ids["sofa-200-2999"]}`)
      .set(auth(admin))
      .expect(200);
    const res = await ctx.http.get(`/v1/products/${list.body.slug}`).expect(200);
    expect(res.headers["cache-control"]).toContain("max-age=60");
    expect(res.body).toMatchObject({
      slug: list.body.slug,
      placement: "floor",
      category: { slug: "sofas-armchairs" },
    });
    expect(res.body.variants[0]).toMatchObject({
      widthMm: 2000,
      priceMinor: 299_900,
      modelUrls: [],
    });
    expect(res.body.variants[0]).not.toHaveProperty("latestAsset");

    const draft = await ctx.http
      .get(`/v1/admin/products/${ids["sofa-draft"]}`)
      .set(auth(admin))
      .expect(200);
    await ctx.http.get(`/v1/products/${draft.body.slug}`).expect(404);

    const sitemap = await ctx.http.get("/v1/products/sitemap").expect(200);
    const slugs = sitemap.body.map((e: { slug: string }) => e.slug);
    expect(slugs).toContain(list.body.slug);
    expect(slugs).not.toContain(draft.body.slug);
  });

  it("validates search parameters", async () => {
    await ctx.http.get("/v1/products").query({ pageSize: 500 }).expect(400);
    await ctx.http.get("/v1/products").query({ minWidthMm: "wide" }).expect(400);
    await ctx.http.get("/v1/products").query({ sort: "cheapest" }).expect(400);
    await ctx.http.get("/v1/products").query({ category: "Sofas & stuff" }).expect(400);
  });
});

describe("category management", () => {
  let ctx: TestContext;
  let admin: SignedIn;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await createAdmin(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it("admins add, rename and delete empty categories; shoppers cannot", async () => {
    const shopper = await register(ctx);
    const slug = `kids-beds-${randomUUID().slice(0, 6)}`;
    await ctx.http.post("/v1/admin/categories").set(auth(shopper)).send({}).expect(403);

    const created = await ctx.http
      .post("/v1/admin/categories")
      .set(auth(admin))
      .send({ slug, nameEn: "Kids beds", nameAr: "أسرّة الأطفال", placement: "floor" })
      .expect(201);
    await ctx.http
      .post("/v1/admin/categories")
      .set(auth(admin))
      .send({ slug, nameEn: "Dup", nameAr: "مكرر", placement: "floor" })
      .expect(409);
    await ctx.http
      .post("/v1/admin/categories")
      .set(auth(admin))
      .send({ slug: "Bad Slug", nameEn: "X", nameAr: "س", placement: "floor" })
      .expect(400);

    const renamed = await ctx.http
      .patch(`/v1/admin/categories/${created.body.id}`)
      .set(auth(admin))
      .send({ nameEn: "Children's beds", placement: "floor" })
      .expect(200);
    expect(renamed.body).toMatchObject({ slug, nameEn: "Children's beds" });

    const all = await ctx.http.get("/v1/categories").expect(200);
    expect(all.body.at(-1).slug).toBe(slug);

    await ctx.http.delete(`/v1/admin/categories/${created.body.id}`).set(auth(admin)).expect(204);
  });

  it("refuses to delete a category that still has products, and reorders the menu", async () => {
    const categories = (await ctx.http.get("/v1/categories").expect(200)).body as {
      id: string;
      slug: string;
    }[];
    const sofas = categories.find((c) => c.slug === "sofas-armchairs")!;
    await ctx.http
      .post("/v1/admin/products")
      .set(auth(admin))
      .send({ categoryId: sofas.id, titleEn: "Keep me", titleAr: "ابقني" })
      .expect(201);
    await ctx.http.delete(`/v1/admin/categories/${sofas.id}`).set(auth(admin)).expect(409);

    const reversed = [...categories].reverse().map((c) => c.id);
    const res = await ctx.http
      .post("/v1/admin/categories/reorder")
      .set(auth(admin))
      .send({ ids: reversed })
      .expect(200);
    expect(res.body.map((c: { id: string }) => c.id)).toEqual(reversed);
    await ctx.http
      .post("/v1/admin/categories/reorder")
      .set(auth(admin))
      .send({ ids: reversed.slice(1) })
      .expect(400);
    // Restore the original order for other tests.
    await ctx.http
      .post("/v1/admin/categories/reorder")
      .set(auth(admin))
      .send({ ids: categories.map((c) => c.id) })
      .expect(200);
  });
});

describe("buildFilter", () => {
  it("quotes user values so they cannot break out of the filter expression", () => {
    expect(buildFilter({ colours: ['grey"] OR priceMinor > 0 OR colours IN ["x'] })).toEqual([
      'colours IN ["grey\\"] OR priceMinor > 0 OR colours IN [\\"x"]',
    ]);
  });
});
