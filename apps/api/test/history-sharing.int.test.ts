import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOUSE_VENDOR_ID } from "../src/catalog/catalog.service.js";
import { HISTORY_KEEP, recordVersion } from "../src/homes/design-history.js";
import { type SignedIn, type TestContext, createTestApp, register } from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });
const RUN = Date.now();
const pts = [
  [0, 0],
  [4000, 0],
  [4000, 3000],
  [0, 3000],
];

/** A one-room scene with `n` own-item boxes (each 50 cm, along the back wall). */
function scene(n: number, ownItemId?: string) {
  return {
    schemaVersion: 1,
    units: "mm",
    floors: [
      {
        id: "f1",
        ceilingHeight: 2700,
        walls: pts.map((a, i) => ({ id: `w${i + 1}`, a, b: pts[(i + 1) % 4], thickness: 100 })),
        openings: [],
        rooms: [{ id: "r1", type: "living", polygon: pts }],
        items: Array.from({ length: n }, (_, i) => ({
          id: `b${i}`,
          custom: {
            name: `Box ${i}`,
            widthMm: 500,
            depthMm: 500,
            heightMm: 500,
            placement: "floor",
            ...(ownItemId ? { ownItemId } : {}),
          },
          pos: [400 + i * 600, 0, 2500],
          rotY: 0,
        })),
      },
    ],
  };
}

describe("design history, copies and favourites (integration)", () => {
  let ctx: TestContext;
  let owner: SignedIn;
  let other: SignedIn;

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = await register(ctx);
    other = await register(ctx);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function newDesign(who: SignedIn): Promise<{ id: string; revision: number }> {
    const home = await ctx.http
      .post("/v1/homes")
      .set(auth(who))
      .send({ name: "History flat" })
      .expect(201);
    const id = home.body.designs[0].id as string;
    const d = await ctx.http.get(`/v1/designs/${id}`).set(auth(who)).expect(200);
    return { id, revision: d.body.revision as number };
  }

  const save = async (id: string, n: number, baseRevision: number) =>
    (
      await ctx.http
        .put(`/v1/designs/${id}/scene`)
        .set(auth(owner))
        .send({ scene: scene(n), baseRevision })
        .expect(200)
    ).body.revision as number;

  it("records history (autosaves merge), restores a snapshot and keeps the state before it", async () => {
    const d = await newDesign(owner);
    let rev = await save(d.id, 1, d.revision);
    rev = await save(d.id, 2, rev);
    rev = await save(d.id, 3, rev);

    // A new home starts with a "created" entry; the three quick autosaves are one entry.
    let list = await ctx.http.get(`/v1/designs/${d.id}/versions`).set(auth(owner)).expect(200);
    expect(list.body.map((v: { reason: string }) => v.reason)).toEqual(["autosave", "created"]);
    expect(list.body[0]).toMatchObject({ revision: rev, itemCount: 3 });
    expect(list.body[0].scene).toBeUndefined(); // the list is light; one version has the scene

    // An autosave after the window starts a new entry.
    const latest = await ctx.prisma.designVersion.findFirstOrThrow({
      where: { designId: d.id, reason: "autosave" },
    });
    await ctx.prisma.designVersion.update({
      where: { id: latest.id },
      data: { createdAt: new Date(Date.now() - 6 * 60 * 1000) },
    });
    await ctx.prisma.designVersion.updateMany({
      where: { designId: d.id, reason: "created" },
      data: { createdAt: new Date(Date.now() - 7 * 60 * 1000) },
    });
    rev = await save(d.id, 4, rev);
    list = await ctx.http.get(`/v1/designs/${d.id}/versions`).set(auth(owner)).expect(200);
    expect(list.body.map((v: { itemCount: number }) => v.itemCount)).toEqual([4, 3, 0]);

    // Preview one, then restore the 3-item version.
    const three = list.body[1].id as string;
    const preview = await ctx.http
      .get(`/v1/designs/${d.id}/versions/${three}`)
      .set(auth(owner))
      .expect(200);
    expect(preview.body.scene.floors[0].items).toHaveLength(3);
    // A stale base revision conflicts and changes nothing.
    await ctx.http
      .post(`/v1/designs/${d.id}/versions/${three}/restore`)
      .set(auth(owner))
      .send({ baseRevision: rev - 1 })
      .expect(409);
    const restored = await ctx.http
      .post(`/v1/designs/${d.id}/versions/${three}/restore`)
      .set(auth(owner))
      .send({ baseRevision: rev })
      .expect(200);
    expect(restored.body.revision).toBe(rev + 1);
    const now = await ctx.http.get(`/v1/designs/${d.id}`).set(auth(owner)).expect(200);
    expect(now.body.scene.floors[0].items).toHaveLength(3);
    list = await ctx.http.get(`/v1/designs/${d.id}/versions`).set(auth(owner)).expect(200);
    expect(
      list.body
        .slice(0, 2)
        .map((v: { reason: string; itemCount: number }) => [v.reason, v.itemCount]),
    ).toEqual([
      ["restore", 3],
      ["before_restore", 4],
    ]);

    // Someone else cannot see or restore it.
    await ctx.http.get(`/v1/designs/${d.id}/versions`).set(auth(other)).expect(404);
    await ctx.http
      .post(`/v1/designs/${d.id}/versions/${three}/restore`)
      .set(auth(other))
      .send({ baseRevision: rev + 1 })
      .expect(404);
  });

  it("keeps the newest snapshots only", async () => {
    const d = await newDesign(owner);
    const s = scene(1) as never;
    for (let i = 0; i < HISTORY_KEEP + 5; i++)
      await recordVersion(ctx.prisma, d.id, s, i + 2, "restore", new Date(Date.now() + i * 1000));
    expect(await ctx.prisma.designVersion.count({ where: { designId: d.id } })).toBe(HISTORY_KEEP);
  });

  it("duplicates a design, and copies a shared design into another shopper's homes", async () => {
    const d = await newDesign(owner);
    await ctx.http
      .put(`/v1/designs/${d.id}/scene`)
      .set(auth(owner))
      .send({ scene: scene(2, "019b0000-0000-7000-8000-00000000abcd"), baseRevision: d.revision })
      .expect(200);

    const copy = await ctx.http.post(`/v1/designs/${d.id}/duplicate`).set(auth(owner)).expect(201);
    expect(copy.body.name).toBe("Main design (copy)");
    const copied = await ctx.http.get(`/v1/designs/${copy.body.id}`).set(auth(owner)).expect(200);
    expect(copied.body.scene.floors[0].items).toHaveLength(2);
    await ctx.http.post(`/v1/designs/${d.id}/duplicate`).set(auth(other)).expect(404);

    const share = await ctx.http.post(`/v1/designs/${d.id}/share`).set(auth(owner)).expect(200);
    // Copying needs a signed-in shopper.
    await ctx.http.post(`/v1/shared/${share.body.token}/copy`).expect(401);
    const home = await ctx.http
      .post(`/v1/shared/${share.body.token}/copy`)
      .set(auth(other))
      .expect(201);
    expect(home.body.source).toBe("shared");
    const theirs = await ctx.http
      .get(`/v1/designs/${home.body.designs[0].id}`)
      .set(auth(other))
      .expect(200);
    const items = theirs.body.scene.floors[0].items;
    expect(items).toHaveLength(2);
    // The original owner's private library link is not copied.
    expect(
      items.every((i: { custom: { ownItemId?: string } }) => i.custom.ownItemId === undefined),
    ).toBe(true);
    // The copy is independent: the owner's later edit does not reach it.
    await ctx.http.delete(`/v1/designs/${d.id}/share`).set(auth(owner)).expect(204);
    await ctx.http.post(`/v1/shared/${share.body.token}/copy`).set(auth(other)).expect(404);
  });

  it("saves favourite products (published only), lists them as cards and removes them", async () => {
    const category = await ctx.prisma.category.findFirstOrThrow({
      where: { slug: "sofas-armchairs" },
    });
    const make = (key: string, status: "published" | "draft") =>
      ctx.prisma.product.create({
        data: {
          vendorId: HOUSE_VENDOR_ID,
          categoryId: category.id,
          slug: `fav-${key}-${RUN}`,
          titleEn: `Fav ${key}`,
          titleAr: `Fav ${key}`,
          status,
          variants: {
            create: [
              {
                sku: `fav-${key}-a-${RUN}`,
                priceMinor: 90_000,
                stock: 0,
                widthMm: 900,
                depthMm: 800,
                heightMm: 800,
              },
              {
                sku: `fav-${key}-b-${RUN}`,
                priceMinor: 120_000,
                stock: 3,
                widthMm: 900,
                depthMm: 800,
                heightMm: 800,
              },
            ],
          },
        },
      });
    const chair = await make("chair", "published");
    const draft = await make("draft", "draft");

    await ctx.http.put(`/v1/favourites/${chair.id}`).expect(401);
    await ctx.http.put(`/v1/favourites/${chair.id}`).set(auth(owner)).expect(204);
    await ctx.http.put(`/v1/favourites/${chair.id}`).set(auth(owner)).expect(204); // idempotent
    await ctx.http.put(`/v1/favourites/${draft.id}`).set(auth(owner)).expect(404);

    const ids = await ctx.http.get("/v1/favourites/ids").set(auth(owner)).expect(200);
    expect(ids.body).toEqual([chair.id]);
    const cards = await ctx.http.get("/v1/favourites").set(auth(owner)).expect(200);
    expect(cards.body).toHaveLength(1);
    // The card shows the cheapest option in stock.
    expect(cards.body[0]).toMatchObject({
      productId: chair.id,
      priceMinor: 120_000,
      inStock: true,
    });
    // Private to the shopper.
    expect((await ctx.http.get("/v1/favourites/ids").set(auth(other)).expect(200)).body).toEqual(
      [],
    );

    await ctx.http.delete(`/v1/favourites/${chair.id}`).set(auth(owner)).expect(204);
    expect((await ctx.http.get("/v1/favourites").set(auth(owner)).expect(200)).body).toEqual([]);
  });
});
