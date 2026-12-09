import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SignedIn, type TestContext, createTestApp, register } from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("img"),
]);

describe("shoppers' own items (integration)", () => {
  let ctx: TestContext;
  let user: SignedIn;
  let other: SignedIn;

  beforeAll(async () => {
    ctx = await createTestApp();
    user = await register(ctx);
    other = await register(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it("creates, lists, edits and deletes private items; others cannot see them", async () => {
    const created = await ctx.http
      .post("/v1/my-items")
      .set(auth(user))
      .send({
        name: "  Our old bed ",
        widthMm: 1600,
        depthMm: 2050,
        heightMm: 450,
        colour: "#A0522D",
      })
      .expect(201);
    expect(created.body).toMatchObject({
      name: "Our old bed",
      placement: "floor",
      colour: "#a0522d",
      photoUrl: null,
    });
    const id = created.body.id as string;

    expect((await ctx.http.get("/v1/my-items").set(auth(user)).expect(200)).body).toHaveLength(1);
    expect((await ctx.http.get("/v1/my-items").set(auth(other)).expect(200)).body).toHaveLength(0);
    await ctx.http
      .patch(`/v1/my-items/${id}`)
      .set(auth(other))
      .send({ name: "Mine now" })
      .expect(404);
    await ctx.http.delete(`/v1/my-items/${id}`).set(auth(other)).expect(404);

    const edited = await ctx.http
      .patch(`/v1/my-items/${id}`)
      .set(auth(user))
      .send({ heightMm: 500, placement: "wall" })
      .expect(200);
    expect(edited.body).toMatchObject({ heightMm: 500, placement: "wall" });

    // Photos: images only, owner only.
    await ctx.http
      .post(`/v1/my-items/${id}/photo`)
      .set(auth(user))
      .attach("photo", Buffer.from("text"), "x.png")
      .expect(400);
    const withPhoto = await ctx.http
      .post(`/v1/my-items/${id}/photo`)
      .set(auth(user))
      .attach("photo", PNG, "bed.png")
      .expect(201);
    expect(withPhoto.body.photoUrl).toMatch(new RegExp(`^/v1/my-items/${id}/photo\\?v=\\d+$`));
    await ctx.http.get(`/v1/my-items/${id}/photo`).set(auth(user)).expect(200);
    await ctx.http.get(`/v1/my-items/${id}/photo`).set(auth(other)).expect(404);

    await ctx.http.delete(`/v1/my-items/${id}`).set(auth(user)).expect(204);
    expect((await ctx.http.get("/v1/my-items").set(auth(user)).expect(200)).body).toHaveLength(0);
  });

  it("validates sizes and caps the library", async () => {
    await ctx.http
      .post("/v1/my-items")
      .set(auth(user))
      .send({ name: "x", widthMm: 0, depthMm: 100, heightMm: 100 })
      .expect(400);
    await ctx.http
      .post("/v1/my-items")
      .set(auth(user))
      .send({ name: "x", widthMm: 100, depthMm: 100, heightMm: 100, colour: "red" })
      .expect(400);
    await ctx.http.post("/v1/my-items").attach("x", PNG).expect(401);
    const heavy = await register(ctx);
    await ctx.prisma.ownItem.createMany({
      data: Array.from({ length: 200 }, (_, i) => ({
        ownerId: heavy.userId,
        name: `Item ${i}`,
        widthMm: 100,
        depthMm: 100,
        heightMm: 100,
      })),
    });
    await ctx.http
      .post("/v1/my-items")
      .set(auth(heavy))
      .send({ name: "One more", widthMm: 100, depthMm: 100, heightMm: 100 })
      .expect(409);
  });

  it("designs can contain own items; they are never priced or put in the bill of materials", async () => {
    const home = await ctx.http
      .post("/v1/homes")
      .set(auth(user))
      .send({ name: "Own items flat" })
      .expect(201);
    const designId = home.body.designs[0].id as string;
    const design = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
    const scene = design.body.scene;
    scene.floors[0].items = [
      {
        id: "i1",
        custom: {
          name: "Old bed",
          widthMm: 1600,
          depthMm: 2050,
          heightMm: 450,
          placement: "floor",
        },
        pos: [1000, 0, 1000],
        rotY: 0,
      },
    ];
    await ctx.http
      .put(`/v1/designs/${designId}/scene`)
      .set(auth(user))
      .send({ scene, baseRevision: design.body.revision })
      .expect(200);
    const bom = await ctx.http.get(`/v1/designs/${designId}/bom`).set(auth(user)).expect(200);
    expect(bom.body).toMatchObject({ lines: [], subtotalMinor: 0 });

    // An item with both a product and a custom size is rejected by the scene schema.
    scene.floors[0].items[0].variantId = "v1";
    const res = await ctx.http
      .put(`/v1/designs/${designId}/scene`)
      .set(auth(user))
      .send({ scene, baseRevision: design.body.revision + 1 })
      .expect(400);
    expect(res.body.error.code).toBe("SCENE_INVALID");
  });
});
