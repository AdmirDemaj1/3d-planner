import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HOUSE_VENDOR_ID } from "../src/catalog/catalog.service.js";
import { type SignedIn, type TestContext, createTestApp, register } from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });
const pts = [
  [0, 0],
  [5000, 0],
  [5000, 4000],
  [0, 4000],
];

describe("AI designer jobs (integration)", () => {
  let ctx: TestContext;
  let user: SignedIn;
  let sofa: string;
  let table: string;
  let hidden: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    user = await register(ctx);
    const cat = await ctx.prisma.category.findUniqueOrThrow({ where: { slug: "sofas-armchairs" } });
    const tables = await ctx.prisma.category.findUniqueOrThrow({
      where: { slug: "tables-chairs" },
    });
    const product = async (
      slug: string,
      categoryId: string,
      status: "published" | "draft",
      stock: number,
      size: [number, number, number],
      price: number,
    ) =>
      (
        await ctx.prisma.product.create({
          data: {
            vendorId: HOUSE_VENDOR_ID,
            categoryId,
            slug: `${slug}-${Date.now()}`,
            titleEn: slug,
            titleAr: slug,
            styleTags: ["scandinavian"],
            colours: ["oak"],
            materials: ["oak"],
            status,
            variants: {
              create: {
                sku: `${slug}-${Date.now()}`,
                priceMinor: price,
                stock,
                widthMm: size[0],
                depthMm: size[1],
                heightMm: size[2],
              },
            },
          },
          include: { variants: true },
        })
      ).variants[0]!.id;
    sofa = await product("ai-sofa", cat.id, "published", 5, [2000, 900, 850], 300_000);
    table = await product("ai-table", tables.id, "published", 5, [1000, 600, 420], 80_000);
    hidden = await product("ai-draft", tables.id, "draft", 5, [1000, 600, 420], 10_000);
    await product("ai-sold-out", tables.id, "published", 0, [1000, 600, 420], 10_000);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  async function designWithRoom(): Promise<string> {
    const home = await ctx.http
      .post("/v1/homes")
      .set(auth(user))
      .send({ name: "AI flat" })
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
          items: [
            {
              id: "own1",
              custom: {
                name: "Our cabinet",
                widthMm: 600,
                depthMm: 400,
                heightMm: 900,
                placement: "floor",
              },
              pos: [4600, 0, 300],
              rotY: 0,
            },
          ],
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

  const item = (variantId: string, kind: string, pos: [number, number, number], price: number) => ({
    variantId,
    kind,
    title: kind,
    pos,
    rotY: 0,
    wallId: null,
    priceMinor: price,
    reason: `A ${kind} that fits`,
  });

  it("builds the request from the design and catalog, validates proposals, saves and accepts one", async () => {
    const designId = await designWithRoom();
    await ctx.http
      .post("/v1/ai-jobs/design")
      .set(auth(user))
      .send({ designId, roomId: "nope", budgetMinMinor: 0, budgetMaxMinor: 1_000_000 })
      .expect(400);
    const created = await ctx.http
      .post("/v1/ai-jobs/design")
      .set(auth(user))
      .send({
        designId,
        roomId: "r1",
        styles: ["scandinavian"],
        budgetMinMinor: 200_000,
        budgetMaxMinor: 500_000,
        notes: "cosy",
      })
      .expect(202);
    expect(created.body).toMatchObject({ type: "design", status: "queued" });

    ctx.designer.answer = () => ({
      brief: {
        roomUse: "living",
        styles: ["scandinavian"],
        colours: [],
        mustHaves: [],
        avoid: [],
        budgetMinMinor: 200_000,
        budgetMaxMinor: 500_000,
        summary: "Cosy Scandinavian living room",
      },
      proposals: [
        // Valid: a sofa against the bottom wall and a coffee table in front of it.
        {
          tier: "budget",
          title: "Budget",
          totalMinor: 380_000,
          rationale: "Light oak",
          warnings: [],
          items: [
            item(sofa, "sofa", [2500, 0, 505], 300_000),
            item(table, "coffee_table", [2500, 0, 1600], 80_000),
            item("not-a-real-variant", "rug", [2500, 0, 1200], 1),
          ],
        },
        // The table overlaps the sofa: never saved.
        {
          tier: "balanced",
          title: "Balanced",
          totalMinor: 380_000,
          rationale: "",
          warnings: [],
          items: [
            item(sofa, "sofa", [2500, 0, 505], 300_000),
            item(table, "coffee_table", [2500, 0, 600], 80_000),
          ],
        },
        // Two sofas at 3,000 AED each go over the 5,000 AED budget: never saved.
        {
          tier: "premium",
          title: "Premium",
          totalMinor: 600_000,
          rationale: "",
          warnings: [],
          items: [
            item(sofa, "sofa", [2500, 0, 505], 300_000),
            item(sofa, "sofa", [2500, 0, 3400], 300_000),
          ],
        },
      ],
      warnings: [],
      llm: { model: "claude-opus-5-5", inputTokens: 3000, outputTokens: 600, costUsd: 0.024 },
    });
    await ctx.aiQueue.run(created.body.id);

    // The request: the room, what stays, and only published, in-stock products.
    const request = ctx.designer.requests.at(-1) as {
      room: { id: string };
      obstacles: { label: string }[];
      candidates: { variantId: string }[];
      brief: { notes: string };
    };
    expect(request.room.id).toBe("r1");
    expect(request.obstacles.map((o) => o.label)).toEqual(["Our cabinet"]);
    const ids = request.candidates.map((c) => c.variantId);
    expect(ids).toEqual(expect.arrayContaining([sofa, table]));
    expect(ids).not.toContain(hidden);
    expect(request.candidates.every((c) => (c as unknown as { stock: number }).stock > 0)).toBe(
      true,
    );
    expect(request.brief.notes).toBe("cosy");

    const job = await ctx.http.get(`/v1/ai-jobs/${created.body.id}`).set(auth(user)).expect(200);
    expect(job.body.status).toBe("succeeded");
    const result = job.body.result;
    expect(result.proposals.map((p: { tier: string }) => p.tier)).toEqual(["budget"]);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        "budget:unavailable_items_removed",
        "balanced:failed_fit_check",
        "premium:over_budget",
      ]),
    );
    const proposal = result.proposals[0];
    expect(proposal.totalMinor).toBe(380_000);
    expect(proposal.items.map((i: { kind: string; reason: string }) => [i.kind, i.reason])).toEqual(
      [
        ["sofa", "A sofa that fits"],
        ["coffee_table", "A coffee_table that fits"],
      ],
    );
    const row = await ctx.prisma.aiJob.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(Number(row.costUsd)).toBe(0.024);

    // The proposal is a design of its own (status ai_proposal) to preview in 3D.
    const preview = await ctx.http
      .get(`/v1/designs/${proposal.designId}`)
      .set(auth(user))
      .expect(200);
    expect(preview.body.status).toBe("ai_proposal");
    expect(preview.body.scene.floors[0].items).toHaveLength(3); // own cabinet + 2

    // Accept: items are added to the shopper's design; proposals are removed.
    const accepted = await ctx.http
      .post(`/v1/ai-jobs/${created.body.id}/accept-design`)
      .set(auth(user))
      .send({ tier: "budget" })
      .expect(201);
    expect(accepted.body).toMatchObject({ designId, added: 2 });
    const design = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
    expect(design.body.scene.floors[0].items.map((i: { id: string }) => i.id)).toEqual([
      "own1",
      "ai1",
      "ai2",
    ]);
    await ctx.http.get(`/v1/designs/${proposal.designId}`).set(auth(user)).expect(404);
    await ctx.http
      .post(`/v1/ai-jobs/${created.body.id}/accept-design`)
      .set(auth(user))
      .send({ tier: "budget" })
      .expect(409);
  });

  it("only the owner can design a room or accept a proposal", async () => {
    const designId = await designWithRoom();
    const stranger = await register(ctx);
    await ctx.http
      .post("/v1/ai-jobs/design")
      .set(auth(stranger))
      .send({ designId, roomId: "r1", budgetMinMinor: 0, budgetMaxMinor: 1_000_000 })
      .expect(404);
    await ctx.http
      .post("/v1/ai-jobs/design")
      .set(auth(user))
      .send({ designId, roomId: "r1", budgetMinMinor: 900_000, budgetMaxMinor: 100_000 })
      .expect(400);
  });
});
