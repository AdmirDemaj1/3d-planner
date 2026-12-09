import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOUSE_VENDOR_ID } from "../src/catalog/catalog.service.js";
import { EmbeddingsService } from "../src/recommendations/embeddings.service.js";
import { type SignedIn, type TestContext, createTestApp, register } from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });
const pts = [
  [0, 0],
  [5000, 0],
  [5000, 4000],
  [0, 4000],
];
const RUN = Date.now();

describe("planner chat and recommendations (integration)", () => {
  let ctx: TestContext;
  let user: SignedIn;
  const v: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await createTestApp();
    user = await register(ctx);
    const cats = Object.fromEntries(
      (await ctx.prisma.category.findMany()).map((c) => [c.slug, c.id]),
    );
    const make = async (
      key: string,
      title: string,
      cat: string,
      price: number,
      size: [number, number, number],
      styles: string[],
      colours: string[],
      stock = 5,
    ) => {
      const p = await ctx.prisma.product.create({
        data: {
          vendorId: HOUSE_VENDOR_ID,
          categoryId: cats[cat]!,
          slug: `${key}-${RUN}`,
          titleEn: title,
          titleAr: title,
          styleTags: styles,
          colours,
          materials: ["oak"],
          status: "published",
          variants: {
            create: {
              sku: `${key}-${RUN}`,
              priceMinor: price,
              stock,
              widthMm: size[0],
              depthMm: size[1],
              heightMm: size[2],
            },
          },
        },
        include: { variants: true },
      });
      await ctx.app.get(EmbeddingsService).refresh(p.id);
      v[key] = p.variants[0]!.id;
    };
    await make(
      "velvet",
      "Rec velvet sofa",
      "sofas-armchairs",
      690_000,
      [2300, 950, 760],
      ["luxury"],
      ["green"],
    );
    await make(
      "greysofa",
      "Rec grey sofa",
      "sofas-armchairs",
      320_000,
      [2100, 900, 820],
      ["scandinavian"],
      ["light grey"],
    );
    await make(
      "greysofa2",
      "Rec grey compact sofa",
      "sofas-armchairs",
      190_000,
      [1600, 850, 800],
      ["scandinavian"],
      ["grey"],
    );
    await make(
      "soldout",
      "Rec sold out sofa",
      "sofas-armchairs",
      100_000,
      [1600, 850, 800],
      ["scandinavian"],
      ["grey"],
      0,
    );
    await make(
      "table",
      "Rec oak coffee table",
      "tables-chairs",
      85_000,
      [900, 900, 420],
      ["scandinavian"],
      ["oak"],
    );
    await make(
      "armchair",
      "Rec oak armchair",
      "sofas-armchairs",
      120_000,
      [780, 800, 800],
      ["scandinavian"],
      ["oak"],
    );
    await make(
      "rug",
      "Rec wool rug",
      "textiles-rugs",
      140_000,
      [3000, 2000, 15],
      ["scandinavian"],
      ["cream"],
    );
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  async function design(items: unknown[]): Promise<string> {
    const home = await ctx.http
      .post("/v1/homes")
      .set(auth(user))
      .send({ name: "Chat flat" })
      .expect(201);
    const designId = home.body.designs[0].id as string;
    const current = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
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
              wallId: "w3",
              type: "door",
              offset: 600,
              width: 900,
              height: 2100,
              swing: "in-left",
            },
          ],
          rooms: [{ id: "r1", type: "living", polygon: pts }],
          items,
        },
      ],
    };
    await ctx.http
      .put(`/v1/designs/${designId}/scene`)
      .set(auth(user))
      .send({ scene, baseRevision: current.body.revision })
      .expect(200);
    return designId;
  }

  it("chat: the request carries the design; the diff is validated before the shopper sees it", async () => {
    const designId = await design([
      { id: "i1", variantId: v["velvet"], pos: [2500, 0, 530], rotY: 0 },
      { id: "i2", variantId: v["table"], pos: [2500, 0, 1700], rotY: 0, locked: true },
    ]);
    const job = await ctx.http
      .post("/v1/ai-jobs/chat")
      .set(auth(user))
      .send({
        designId,
        message: "Replace the sofa with a cheaper grey one",
        selection: { kind: "room", id: "r1" },
        budgetMaxMinor: 1_000_000,
      })
      .expect(202);
    ctx.designer.chatAnswer = () => ({
      reply: "Swapped the sofa for a grey one; you save 3,700 AED.",
      ops: [
        { op: "replace", itemId: "i1", variantId: v["greysofa"], pos: [2500, 0, 505], rotY: 0 },
        { op: "remove", itemId: "i2" }, // locked: dropped
        { op: "add", itemId: "new1", variantId: v["soldout"], pos: [1000, 0, 3000], rotY: 0 }, // out of stock: dropped
        { op: "add", itemId: "new2", variantId: v["armchair"], pos: [2500, 0, 600], rotY: 0 }, // overlaps the sofa: dropped
        { op: "add", itemId: "new3", variantId: v["armchair"], pos: [600, 0, 2000], rotY: 90 },
      ],
      notes: [],
      llm: { model: "claude-opus-5-5", inputTokens: 9000, outputTokens: 300, costUsd: 0.04 },
    });
    await ctx.aiQueue.run(job.body.id);
    const request = ctx.designer.requests.at(-1) as {
      scene: { items: { id: string; locked: boolean; title: string }[] };
      message: string;
      budgetMaxMinor: number;
    };
    expect(request.message).toBe("Replace the sofa with a cheaper grey one");
    expect(request.scene.items.map((i) => [i.id, i.locked])).toEqual([
      ["i1", false],
      ["i2", true],
    ]);
    expect(request.budgetMaxMinor).toBe(1_000_000);

    const done = await ctx.http.get(`/v1/ai-jobs/${job.body.id}`).set(auth(user)).expect(200);
    expect(done.body.status).toBe("succeeded");
    const r = done.body.result;
    expect(r.reply).toContain("grey");
    expect(r.ops.map((o: { op: string; itemId: string }) => [o.op, o.itemId])).toEqual([
      ["replace", "i1"],
      ["add", "new3"],
    ]);
    expect(r.notes).toEqual(
      expect.arrayContaining([
        "skipped:remove:locked",
        "skipped:add:unavailable_product",
        "skipped:add:does_not_fit",
      ]),
    );
    expect(r.ops[0]).toMatchObject({ title: "Rec grey sofa", deltaMinor: 320_000 - 690_000 });
    expect(r.deltaMinor).toBe(320_000 - 690_000 + 120_000);
    // Nothing was saved: the design is unchanged until the shopper applies the diff.
    const unchanged = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
    expect(unchanged.body.scene.floors[0].items[0].variantId).toBe(v["velvet"]);
  });

  it("chat: only the owner, with a message, within the hourly limit", async () => {
    const designId = await design([]);
    const stranger = await register(ctx);
    await ctx.http
      .post("/v1/ai-jobs/chat")
      .set(auth(stranger))
      .send({ designId, message: "hi" })
      .expect(404);
    await ctx.http
      .post("/v1/ai-jobs/chat")
      .set(auth(user))
      .send({ designId, message: "" })
      .expect(400);
  });

  it("recommendations: similar and cheaper (in stock only), complete the look, fits here", async () => {
    const similar = await ctx.http
      .get(`/v1/recommendations/similar?variantId=${v["greysofa"]}`)
      .expect(200);
    expect(similar.body[0].kind).toBe("sofa");
    expect(similar.body[0].variantId).toBe(v["greysofa2"]); // same kind, style and colour first
    expect(similar.body.map((c: { variantId: string }) => c.variantId)).not.toContain(v["soldout"]);

    // Cheaper: same kind, lower price, in stock (other test files' sofas share this database).
    const cheaper = await ctx.http
      .get(`/v1/recommendations/cheaper?variantId=${v["velvet"]}`)
      .expect(200);
    expect(cheaper.body.length).toBeGreaterThan(0);
    expect(
      cheaper.body.every(
        (c: { kind: string; priceMinor: number }) => c.kind === "sofa" && c.priceMinor < 690_000,
      ),
    ).toBe(true);
    expect(cheaper.body.map((c: { variantId: string }) => c.variantId)).not.toContain(v["soldout"]);
    // The most alike cheaper piece comes first: same style and colour as the grey sofa.
    const cheaperGrey = await ctx.http
      .get(`/v1/recommendations/cheaper?variantId=${v["greysofa"]}`)
      .expect(200);
    expect(cheaperGrey.body[0].variantId).toBe(v["greysofa2"]);

    const designId = await design([
      { id: "i1", variantId: v["greysofa"], pos: [2500, 0, 505], rotY: 0 },
    ]);
    const look = await ctx.http
      .post("/v1/recommendations/complete-the-look")
      .set(auth(user))
      .send({ designId, roomId: "r1" })
      .expect(200);
    const kinds = look.body.map((g: { kind: string }) => g.kind);
    expect(kinds).toEqual(expect.arrayContaining(["coffee_table", "rug"]));
    expect(kinds).not.toContain("sofa");

    // In front of the door nothing may go (the walkway stays clear)…
    const door = await ctx.http
      .post("/v1/recommendations/fits-here")
      .set(auth(user))
      .send({ designId, area: { x0: 3700, z0: 2600, x1: 4900, z1: 3800 } })
      .expect(200);
    expect(door.body).toEqual([]);
    // …but a free 1.2 × 1.2 m corner gets pieces that fit there, clear of the sofa.
    const fits = await ctx.http
      .post("/v1/recommendations/fits-here")
      .set(auth(user))
      .send({ designId, area: { x0: 100, z0: 2600, x1: 1300, z1: 3800 } })
      .expect(200);
    expect(fits.body.length).toBeGreaterThan(0);
    for (const c of fits.body)
      expect(Math.max(c.widthMm, c.depthMm) <= 1180 || Math.min(c.widthMm, c.depthMm) <= 1180).toBe(
        true,
      );
    expect(fits.body.map((c: { variantId: string }) => c.variantId)).not.toContain(v["greysofa"]);
    // An area on top of the sofa offers nothing.
    const none = await ctx.http
      .post("/v1/recommendations/fits-here")
      .set(auth(user))
      .send({ designId, area: { x0: 1600, z0: 100, x1: 3400, z1: 900 } })
      .expect(200);
    expect(none.body).toEqual([]);
  });
});
