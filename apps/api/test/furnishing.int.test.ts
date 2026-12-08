import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOUSE_VENDOR_ID } from "../src/catalog/catalog.service.js";
import {
  type SignedIn,
  type TestContext,
  createAdmin,
  createTestApp,
  register,
} from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });

describe("furnishing: planner variants, bill of materials, sharing (integration)", () => {
  let ctx: TestContext;
  let admin: SignedIn;
  let user: SignedIn;
  let categoryId: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await createAdmin(ctx);
    user = await register(ctx);
    const categories = await ctx.http.get("/v1/categories").expect(200);
    categoryId = categories.body.find((c: { slug: string }) => c.slug === "lighting").id;
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  async function variant(priceAed: number, stock: number, publish = true, placement?: string) {
    const p = await ctx.http
      .post("/v1/admin/products")
      .set(auth(admin))
      .send({
        categoryId,
        titleEn: `Item ${n}`,
        titleAr: "قطعة",
        ...(placement ? { placement } : {}),
      })
      .expect(201);
    const v = await ctx.http
      .post(`/v1/admin/products/${p.body.id}/variants`)
      .set(auth(admin))
      .send({
        sku: `FUR-${Date.now()}-${n++}`,
        priceMinor: priceAed * 100,
        stock,
        widthMm: 2000,
        depthMm: 900,
        heightMm: 850,
      })
      .expect(201);
    if (publish)
      await ctx.http
        .patch(`/v1/admin/products/${p.body.id}`)
        .set(auth(admin))
        .send({ status: "published" })
        .expect(200);
    return { variantId: v.body.variants[0].id as string, productId: p.body.id as string };
  }

  function sceneWith(variantIds: string[]) {
    return {
      schemaVersion: 1,
      units: "mm",
      floors: [
        {
          id: "f1",
          ceilingHeight: 2700,
          walls: [{ id: "w1", a: [0, 0], b: [5000, 0], thickness: 150, material: "warm-white" }],
          openings: [],
          rooms: [],
          items: variantIds.map((variantId, i) => ({
            id: `i${i + 1}`,
            variantId,
            pos: [1000 + i * 10, 0, 1000],
            rotY: 0,
          })),
        },
      ],
    };
  }

  async function design(variantIds: string[]) {
    const home = await ctx.http
      .post("/v1/homes")
      .set(auth(user))
      .send({ name: "Furnished" })
      .expect(201);
    const id = home.body.designs[0].id as string;
    await ctx.http
      .put(`/v1/designs/${id}/scene`)
      .set(auth(user))
      .send({ scene: sceneWith(variantIds), baseRevision: 1 })
      .expect(200);
    return id;
  }

  it("looks up variants for the planner: size, placement (product override), price; published only", async () => {
    const lamp = await variant(199, 10, true, "floor");
    const draft = await variant(99, 10, false);
    const res = await ctx.http
      .get("/v1/products/variants")
      .query({ ids: `${lamp.variantId},${draft.variantId},not-a-uuid` })
      .expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      variantId: lamp.variantId,
      widthMm: 2000,
      depthMm: 900,
      heightMm: 850,
      placement: "floor", // product override of the category's "ceiling"
      categorySlug: "lighting",
      priceMinor: 19_900,
      modelUrls: [],
    });
  });

  it("bill of materials: aggregates quantities, live prices, stock status and per-vendor totals", async () => {
    const a = await variant(500, 10);
    const b = await variant(1000, 1); // only one in stock
    const c = await variant(300, 5, false); // unpublished → unavailable
    const id = await design([
      a.variantId,
      a.variantId,
      a.variantId,
      b.variantId,
      b.variantId,
      c.variantId,
    ]);

    const res = await ctx.http.get(`/v1/designs/${id}/bom`).set(auth(user)).expect(200);
    const line = (v: string) =>
      res.body.lines.find((l: { variantId: string }) => l.variantId === v);
    expect(line(a.variantId)).toMatchObject({
      quantity: 3,
      unitPriceMinor: 50_000,
      lineTotalMinor: 150_000,
      status: "in_stock",
    });
    expect(line(b.variantId)).toMatchObject({ quantity: 2, status: "insufficient_stock" });
    expect(line(c.variantId)).toMatchObject({
      quantity: 1,
      status: "unavailable",
      unitPriceMinor: 0,
    });
    expect(res.body).toMatchObject({ itemCount: 6, subtotalMinor: 150_000, allAvailable: false });
    expect(res.body.vendors).toEqual([
      { vendorId: HOUSE_VENDOR_ID, vendorName: "HomeCraft", itemCount: 3, subtotalMinor: 150_000 },
    ]);

    // Live: a price change shows up immediately.
    await ctx.http
      .patch(`/v1/admin/variants/${a.variantId}`)
      .set(auth(admin))
      .send({ priceMinor: 45_000 })
      .expect(200);
    const again = await ctx.http.get(`/v1/designs/${id}/bom`).set(auth(user)).expect(200);
    expect(again.body.subtotalMinor).toBe(135_000);

    const other = await register(ctx);
    await ctx.http.get(`/v1/designs/${id}/bom`).set(auth(other)).expect(404);
  });

  it("the bill of materials goes into the cart in one call with matching totals", async () => {
    const a = await variant(250, 50);
    const b = await variant(120, 50);
    const ids = [...Array(8).fill(a.variantId), ...Array(4).fill(b.variantId)];
    const id = await design(ids);
    const bom = await ctx.http.get(`/v1/designs/${id}/bom`).set(auth(user)).expect(200);
    const shopper = await register(ctx);
    const cart = await ctx.http
      .post("/v1/cart/items/bulk")
      .set(auth(shopper))
      .send({
        items: bom.body.lines.map((l: { variantId: string; quantity: number }) => ({
          variantId: l.variantId,
          quantity: l.quantity,
        })),
      })
      .expect(200);
    expect(cart.body.cart.itemCount).toBe(12);
    expect(cart.body.cart.subtotalMinor).toBe(bom.body.subtotalMinor);
    expect(cart.body.skipped).toEqual([]);
  });

  it("share links are read-only, public, and can be turned off", async () => {
    const id = await design([]);
    const share = await ctx.http.post(`/v1/designs/${id}/share`).set(auth(user)).expect(200);
    const again = await ctx.http.post(`/v1/designs/${id}/share`).set(auth(user)).expect(200);
    expect(again.body.token).toBe(share.body.token);

    const shared = await ctx.http.get(`/v1/shared/${share.body.token}`).expect(200);
    expect(shared.body).toMatchObject({ homeName: "Furnished", designName: "Main design" });
    expect(shared.body.scene.floors[0].walls[0].material).toBe("warm-white");

    const stranger = await register(ctx);
    await ctx.http.post(`/v1/designs/${id}/share`).set(auth(stranger)).expect(404);

    await ctx.http.delete(`/v1/designs/${id}/share`).set(auth(user)).expect(204);
    await ctx.http.get(`/v1/shared/${share.body.token}`).expect(404);
    await ctx.http.get("/v1/shared/x").expect(404);
  });
});
