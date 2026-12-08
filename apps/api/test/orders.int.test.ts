import { randomUUID } from "node:crypto";
import type request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type SignedIn,
  type TestContext,
  WEB_ORIGIN,
  createAdmin,
  createTestApp,
  register,
} from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });

const ADDRESS = {
  fullName: "Sara Ahmed",
  phone: "+971501234567",
  emirate: "dubai",
  area: "Dubai Marina",
  street: "Al Marsa Street",
  building: "Marina Heights B",
  apartment: "1204",
};

function cartCookie(res: request.Response): string | undefined {
  const header = res.headers["set-cookie"] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith("hc_cart="))?.split(";")[0];
}

describe("cart, checkout and orders (integration, real Postgres)", () => {
  let ctx: TestContext;
  let admin: SignedIn;
  let categoryId: string;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await createAdmin(ctx);
    const categories = await ctx.http.get("/v1/categories").expect(200);
    categoryId = categories.body.find((c: { slug: string }) => c.slug === "sofas-armchairs").id;
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  /** A published product with one variant; returns the variant id. */
  async function variant(
    priceAed = 500,
    stock = 5,
    publish = true,
  ): Promise<{ variantId: string; productId: string }> {
    const p = await ctx.http
      .post("/v1/admin/products")
      .set(auth(admin))
      .send({ categoryId, titleEn: `Cart sofa ${n}`, titleAr: "كنبة" })
      .expect(201);
    const v = await ctx.http
      .post(`/v1/admin/products/${p.body.id}/variants`)
      .set(auth(admin))
      .send({
        sku: `CART-${Date.now()}-${n++}`,
        priceMinor: priceAed * 100,
        stock,
        widthMm: 2000,
        depthMm: 900,
        heightMm: 850,
      })
      .expect(201);
    if (publish) {
      await ctx.http
        .patch(`/v1/admin/products/${p.body.id}`)
        .set(auth(admin))
        .send({ status: "published" })
        .expect(200);
    }
    return { variantId: v.body.variants[0].id, productId: p.body.id };
  }

  const stockOf = async (variantId: string) =>
    (await ctx.prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).stock;

  const addAsUser = (user: SignedIn, variantId: string, quantity = 1) =>
    ctx.http.post("/v1/cart/items").set(auth(user)).send({ variantId, quantity });

  const checkout = (user: SignedIn, expectedTotalMinor: number, key = randomUUID()) =>
    ctx.http
      .post("/v1/checkout")
      .set(auth(user))
      .set("Idempotency-Key", key)
      .send({ shippingAddress: ADDRESS, paymentMethod: "pay_on_delivery", expectedTotalMinor });

  describe("cart", () => {
    it("guests get a cart cookie; totals include the delivery fee below the free-delivery threshold", async () => {
      const { variantId } = await variant(500);
      const add = await ctx.http
        .post("/v1/cart/items")
        .send({ variantId, quantity: 2 })
        .expect(200);
      const raw = (add.headers["set-cookie"] as unknown as string[]).find((c) =>
        c.startsWith("hc_cart="),
      )!;
      expect(raw).toMatch(/HttpOnly/);
      expect(raw).toMatch(/Path=\/v1/);
      expect(add.body).toMatchObject({
        itemCount: 2,
        subtotalMinor: 100_000,
        deliveryFeeMinor: 9_900,
        totalMinor: 109_900,
        canCheckout: true,
      });

      const cookie = cartCookie(add)!;
      const again = await ctx.http.get("/v1/cart").set("Cookie", cookie).expect(200);
      expect(again.body.items[0]).toMatchObject({ variantId, quantity: 2, issue: null });
      expect(again.headers["cache-control"]).toBe("no-store");

      // Free delivery from AED 2,000.
      const more = await ctx.http
        .post("/v1/cart/items")
        .set("Cookie", cookie)
        .send({ variantId, quantity: 2 })
        .expect(200);
      expect(more.body).toMatchObject({
        subtotalMinor: 200_000,
        deliveryFeeMinor: 0,
        totalMinor: 200_000,
      });
    });

    it("refuses more than the available stock, unknown variants, and untrusted origins", async () => {
      const { variantId } = await variant(500, 2);
      const res = await ctx.http
        .post("/v1/cart/items")
        .send({ variantId, quantity: 3 })
        .expect(409);
      expect(res.body.error).toMatchObject({ code: "OUT_OF_STOCK", details: { available: 2 } });
      await ctx.http
        .post("/v1/cart/items")
        .send({ variantId: randomUUID(), quantity: 1 })
        .expect(404);
      await ctx.http
        .post("/v1/cart/items")
        .set("Origin", "https://evil.example")
        .send({ variantId, quantity: 1 })
        .expect(403);
      await ctx.http.post("/v1/cart/items").send({ variantId, quantity: 0 }).expect(400);
    });

    it("cannot add unpublished products", async () => {
      const { variantId } = await variant(500, 5, false);
      await ctx.http.post("/v1/cart/items").send({ variantId, quantity: 1 }).expect(404);
    });

    it("merges the guest cart into the user's cart after sign-in and clears the cookie", async () => {
      const x = await variant(100);
      const y = await variant(200);
      const user = await register(ctx);
      await addAsUser(user, x.variantId, 2).expect(200);
      await addAsUser(user, y.variantId, 1).expect(200);

      const guest = await ctx.http
        .post("/v1/cart/items")
        .send({ variantId: x.variantId, quantity: 1 })
        .expect(200);
      const merged = await ctx.http
        .get("/v1/cart")
        .set(auth(user))
        .set("Cookie", cartCookie(guest)!)
        .expect(200);
      const quantities = Object.fromEntries(
        merged.body.items.map((i: { variantId: string; quantity: number }) => [
          i.variantId,
          i.quantity,
        ]),
      );
      expect(quantities).toEqual({ [x.variantId]: 3, [y.variantId]: 1 });
      expect((merged.headers["set-cookie"] as unknown as string[]).join()).toMatch(/hc_cart=;/);

      // The guest cart is gone.
      const after = await ctx.http.get("/v1/cart").set("Cookie", cartCookie(guest)!).expect(200);
      expect(after.body.items).toEqual([]);
    });

    it("flags price changes and unpublished products; changing quantity acknowledges the new price", async () => {
      const a = await variant(500);
      const b = await variant(300);
      const user = await register(ctx);
      await addAsUser(user, a.variantId).expect(200);
      await addAsUser(user, b.variantId).expect(200);

      await ctx.http
        .patch(`/v1/admin/variants/${a.variantId}`)
        .set(auth(admin))
        .send({ priceMinor: 55_000 })
        .expect(200);
      await ctx.http
        .patch(`/v1/admin/products/${b.productId}`)
        .set(auth(admin))
        .send({ status: "draft" })
        .expect(200);

      const cart = await ctx.http.get("/v1/cart").set(auth(user)).expect(200);
      const line = (id: string) =>
        cart.body.items.find((i: { variantId: string }) => i.variantId === id);
      expect(line(a.variantId)).toMatchObject({
        issue: "price_changed",
        unitPriceMinor: 55_000,
        unitPriceAtAddMinor: 50_000,
      });
      expect(line(b.variantId).issue).toBe("unpublished");
      expect(cart.body).toMatchObject({ subtotalMinor: 55_000, canCheckout: false });

      const updated = await ctx.http
        .patch(`/v1/cart/items/${a.variantId}`)
        .set(auth(user))
        .send({ quantity: 2 })
        .expect(200);
      expect(
        updated.body.items.find((i: { variantId: string }) => i.variantId === a.variantId).issue,
      ).toBeNull();
      await ctx.http.delete(`/v1/cart/items/${b.variantId}`).set(auth(user)).expect(200);
      expect((await ctx.http.get("/v1/cart").set(auth(user))).body.canCheckout).toBe(true);
    });

    it("bulk-adds a design, skipping unavailable items", async () => {
      const ok = await variant(100, 10);
      const soldOut = await variant(100, 0);
      const res = await ctx.http
        .post("/v1/cart/items/bulk")
        .send({
          items: [
            { variantId: ok.variantId, quantity: 2 },
            { variantId: ok.variantId, quantity: 2 },
            { variantId: soldOut.variantId, quantity: 1 },
            { variantId: randomUUID(), quantity: 1 },
          ],
        })
        .expect(200);
      expect(res.body.cart.items).toHaveLength(1);
      expect(res.body.cart.items[0].quantity).toBe(4);
      expect(res.body.skipped.map((s: { reason: string }) => s.reason).sort()).toEqual([
        "not_found",
        "out_of_stock",
      ]);
    });
  });

  describe("checkout", () => {
    it("requires sign-in, an idempotency key and a non-empty cart", async () => {
      await ctx.http.post("/v1/checkout").send({}).expect(401);
      const user = await register(ctx);
      await ctx.http
        .post("/v1/checkout")
        .set(auth(user))
        .send({ shippingAddress: ADDRESS, paymentMethod: "pay_on_delivery", expectedTotalMinor: 0 })
        .expect(400);
      const empty = await checkout(user, 0).expect(400);
      expect(empty.body.error.code).toBe("CART_EMPTY");
    });

    it("validates the address and payment method", async () => {
      const { variantId } = await variant();
      const user = await register(ctx);
      await addAsUser(user, variantId).expect(200);
      await ctx.http
        .post("/v1/checkout")
        .set(auth(user))
        .set("Idempotency-Key", randomUUID())
        .send({
          shippingAddress: { ...ADDRESS, emirate: "riyadh" },
          paymentMethod: "pay_on_delivery",
          expectedTotalMinor: 59_900,
        })
        .expect(400);
      await ctx.http
        .post("/v1/checkout")
        .set(auth(user))
        .set("Idempotency-Key", randomUUID())
        .send({ shippingAddress: ADDRESS, paymentMethod: "bitcoin", expectedTotalMinor: 59_900 })
        .expect(400);
    });

    it("places an order: reserves stock, snapshots items, empties the cart, emails the customer; retries are idempotent", async () => {
      const { variantId } = await variant(500, 5);
      const user = await register(ctx);
      await addAsUser(user, variantId, 2).expect(200);
      const key = randomUUID();

      const res = await checkout(user, 109_900, key).expect(201);
      expect(res.body).toMatchObject({
        status: "placed",
        paymentMethod: "pay_on_delivery",
        paymentStatus: "pending",
        subtotalMinor: 100_000,
        deliveryFeeMinor: 9_900,
        totalMinor: 109_900,
        cancellable: true,
        shippingAddress: { emirate: "dubai", fullName: "Sara Ahmed" },
      });
      expect(res.body.number).toMatch(/^HC-\d{6}$/);
      expect(res.body.items[0]).toMatchObject({
        quantity: 2,
        unitPriceMinor: 50_000,
        lineTotalMinor: 100_000,
        widthMm: 2000,
      });
      expect(res.body.events.map((e: { status: string }) => e.status)).toEqual(["placed"]);
      expect(await stockOf(variantId)).toBe(3);
      expect((await ctx.http.get("/v1/cart").set(auth(user))).body.items).toEqual([]);
      expect(ctx.mail.lastTo(user.email)?.subject).toContain(res.body.number);

      const retry = await checkout(user, 109_900, key).expect(201);
      expect(retry.body.number).toBe(res.body.number);
      expect(await stockOf(variantId)).toBe(3);
    });

    it("refuses when the total changed since the shopper reviewed it (PRICE_CHANGED)", async () => {
      const { variantId } = await variant(500, 5);
      const user = await register(ctx);
      await addAsUser(user, variantId).expect(200);
      const res = await checkout(user, 50_000).expect(409);
      expect(res.body.error).toMatchObject({
        code: "PRICE_CHANGED",
        details: { totalMinor: 59_900 },
      });
      expect(await stockOf(variantId)).toBe(5);
    });

    it("never sells the last unit twice (concurrent checkouts)", async () => {
      const { variantId } = await variant(500, 1);
      const [u1, u2] = await Promise.all([register(ctx), register(ctx)]);
      await addAsUser(u1!, variantId).expect(200);
      await addAsUser(u2!, variantId).expect(200);
      const results = await Promise.all([checkout(u1!, 59_900), checkout(u2!, 59_900)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await stockOf(variantId)).toBe(0);
    });

    it("includes a guest cart picked before signing in", async () => {
      const { variantId } = await variant(300, 5);
      const guest = await ctx.http
        .post("/v1/cart/items")
        .set("Origin", WEB_ORIGIN)
        .send({ variantId, quantity: 1 })
        .expect(200);
      const user = await register(ctx);
      const res = await ctx.http
        .post("/v1/checkout")
        .set(auth(user))
        .set("Cookie", cartCookie(guest)!)
        .set("Idempotency-Key", randomUUID())
        .send({
          shippingAddress: ADDRESS,
          paymentMethod: "pay_on_delivery",
          expectedTotalMinor: 39_900,
        })
        .expect(201);
      expect(res.body.items).toHaveLength(1);
    });
  });

  describe("orders", () => {
    async function placedOrder(stock = 5) {
      const { variantId } = await variant(500, stock);
      const user = await register(ctx);
      await addAsUser(user, variantId).expect(200);
      const order = await checkout(user, 59_900).expect(201);
      return { user, variantId, number: order.body.number as string };
    }

    it("shoppers see only their own orders", async () => {
      const { user, number } = await placedOrder();
      const list = await ctx.http.get("/v1/orders").set(auth(user)).expect(200);
      expect(list.body.items.map((o: { number: string }) => o.number)).toEqual([number]);
      await ctx.http.get(`/v1/orders/${number}`).set(auth(user)).expect(200);
      const stranger = await register(ctx);
      await ctx.http.get(`/v1/orders/${number}`).set(auth(stranger)).expect(404);
      await ctx.http.get("/v1/orders/not-a-number").set(auth(user)).expect(400);
    });

    it("shoppers can cancel a placed order; stock is restored", async () => {
      const { user, variantId, number } = await placedOrder(5);
      expect(await stockOf(variantId)).toBe(4);
      const res = await ctx.http
        .post(`/v1/orders/${number}/cancel`)
        .set(auth(user))
        .send({ reason: "Changed my mind" })
        .expect(200);
      expect(res.body).toMatchObject({
        status: "cancelled",
        cancelledReason: "Changed my mind",
        cancellable: false,
      });
      expect(await stockOf(variantId)).toBe(5);
      await ctx.http.post(`/v1/orders/${number}/cancel`).set(auth(user)).send({}).expect(409);
    });

    it("admin moves an order through confirmed → shipped → delivered; delivery marks it paid; status emails go out", async () => {
      const { user, number } = await placedOrder();
      const status = (body: object) =>
        ctx.http.post(`/v1/admin/orders/${number}/status`).set(auth(admin)).send(body);

      await status({ status: "delivered" }).expect(409);
      await status({ status: "confirmed" }).expect(200);
      await ctx.http.post(`/v1/orders/${number}/cancel`).set(auth(user)).send({}).expect(409);
      const shipped = await status({ status: "shipped", trackingNumber: "ARX-123456" }).expect(200);
      expect(shipped.body).toMatchObject({ status: "shipped", trackingNumber: "ARX-123456" });
      expect(ctx.mail.lastTo(user.email)?.text).toContain("ARX-123456");

      await ctx.http
        .post(`/v1/admin/orders/${number}/refund`)
        .set(auth(admin))
        .send({})
        .expect(409);
      const delivered = await status({ status: "delivered" }).expect(200);
      expect(delivered.body).toMatchObject({ status: "delivered", paymentStatus: "paid" });
      expect(delivered.body.events.map((e: { status: string }) => e.status)).toEqual([
        "placed",
        "confirmed",
        "shipped",
        "delivered",
      ]);
      expect(delivered.body.customer).toMatchObject({ email: user.email });

      const refunded = await ctx.http
        .post(`/v1/admin/orders/${number}/refund`)
        .set(auth(admin))
        .send({ reason: "Damaged leg" })
        .expect(200);
      expect(refunded.body.paymentStatus).toBe("refunded");
    });

    it("admin cancellation needs a reason and restores stock", async () => {
      const { variantId, number } = await placedOrder(3);
      await ctx.http
        .post(`/v1/admin/orders/${number}/status`)
        .set(auth(admin))
        .send({ status: "cancelled" })
        .expect(400);
      await ctx.http
        .post(`/v1/admin/orders/${number}/status`)
        .set(auth(admin))
        .send({ status: "cancelled", note: "Customer unreachable" })
        .expect(200);
      expect(await stockOf(variantId)).toBe(3);
    });

    it("admin order routes are admin-only, and list orders newest first", async () => {
      const { user, number } = await placedOrder();
      await ctx.http.get("/v1/admin/orders").set(auth(user)).expect(403);
      const list = await ctx.http
        .get("/v1/admin/orders?status=placed&pageSize=100")
        .set(auth(admin))
        .expect(200);
      expect(list.body.items[0]).toMatchObject({ number, customerEmail: user.email });
    });
  });
});
