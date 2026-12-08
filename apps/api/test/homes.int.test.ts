import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type SignedIn,
  type TestContext,
  createAdmin,
  createTestApp,
  register,
} from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });

/** A valid single-room scene: a 4.20 × 3.60 m room. */
function roomScene(width = 4200, depth = 3600) {
  return {
    schemaVersion: 1,
    units: "mm",
    floors: [
      {
        id: "f1",
        ceilingHeight: 2700,
        walls: [
          { id: "w1", a: [0, 0], b: [width, 0], thickness: 150 },
          { id: "w2", a: [width, 0], b: [width, depth], thickness: 150 },
          { id: "w3", a: [width, depth], b: [0, depth], thickness: 150 },
          { id: "w4", a: [0, depth], b: [0, 0], thickness: 150 },
        ],
        openings: [
          {
            id: "d1",
            wallId: "w1",
            type: "door",
            offset: 600,
            width: 900,
            height: 2100,
            swing: "in-left",
          },
        ],
        rooms: [
          {
            id: "r1",
            type: "living",
            name: "Living",
            polygon: [
              [0, 0],
              [width, 0],
              [width, depth],
              [0, depth],
            ],
          },
        ],
        items: [],
      },
    ],
  };
}

describe("homes, designs and sample plans (integration, real Postgres)", () => {
  let ctx: TestContext;
  let user: SignedIn;

  beforeAll(async () => {
    ctx = await createTestApp();
    user = await register(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe("sample plans", () => {
    it("seeds 15+ published samples of every type, public and cacheable", async () => {
      const res = await ctx.http.get("/v1/samples").expect(200);
      expect(res.body.length).toBeGreaterThanOrEqual(15);
      expect(new Set(res.body.map((s: { type: string }) => s.type)).size).toBe(7);
      expect(res.headers["cache-control"]).toContain("max-age=60");
      const studio = res.body.find((s: { slug: string }) => s.slug === "studio-compact");
      expect(studio).toMatchObject({ areaMm2: 28_800_000, roomCount: 4, published: true });
      expect(studio.scene.floors[0].walls.length).toBeGreaterThan(4);
    });

    it("admins create, edit, publish and delete samples; scenes are validated", async () => {
      const admin = await createAdmin(ctx);
      await ctx.http.post("/v1/admin/samples").set(auth(user)).send({}).expect(403);
      const created = await ctx.http
        .post("/v1/admin/samples")
        .set(auth(admin))
        .send({
          slug: `garden-flat-${Date.now()}`,
          nameEn: "Garden flat",
          nameAr: "شقة بحديقة",
          type: "one_bedroom",
        })
        .expect(201);
      expect(created.body).toMatchObject({ published: false, areaMm2: 0 });
      await ctx.http.get(`/v1/samples/${created.body.slug}`).expect(404);

      await ctx.http
        .put(`/v1/admin/samples/${created.body.id}/scene`)
        .set(auth(admin))
        .send({ scene: { schemaVersion: 1, units: "cm", floors: [] } })
        .expect(400);
      const saved = await ctx.http
        .put(`/v1/admin/samples/${created.body.id}/scene`)
        .set(auth(admin))
        .send({ scene: roomScene() })
        .expect(200);
      expect(saved.body.areaMm2).toBe(15_120_000);

      await ctx.http
        .patch(`/v1/admin/samples/${created.body.id}`)
        .set(auth(admin))
        .send({ published: true })
        .expect(200);
      const pub = await ctx.http.get(`/v1/samples/${created.body.slug}`).expect(200);
      expect(pub.body.areaMm2).toBe(15_120_000);
      await ctx.http.delete(`/v1/admin/samples/${created.body.id}`).set(auth(admin)).expect(204);
    });
  });

  describe("homes", () => {
    it("Sprint 6 acceptance: a sample plan can be copied into My homes and edited", async () => {
      const home = await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "Our flat", sampleSlug: "two-bedroom-compact" })
        .expect(201);
      expect(home.body).toMatchObject({
        name: "Our flat",
        source: "sample",
        sampleSlug: "two-bedroom-compact",
      });
      expect(home.body.designs).toHaveLength(1);
      const designId = home.body.designs[0].id;

      const design = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
      expect(design.body.revision).toBe(1);
      const scene = design.body.scene;
      const sample = await ctx.http.get("/v1/samples/two-bedroom-compact").expect(200);
      expect(scene).toEqual(sample.body.scene);

      // Edit the copy: rename a room. The sample itself is unchanged.
      scene.floors[0].rooms[0].name = "Our bedroom";
      const saved = await ctx.http
        .put(`/v1/designs/${designId}/scene`)
        .set(auth(user))
        .send({ scene, baseRevision: 1 })
        .expect(200);
      expect(saved.body.revision).toBe(2);
      const reloaded = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
      expect(reloaded.body.scene).toEqual(scene);
      expect(
        (await ctx.http.get("/v1/samples/two-bedroom-compact")).body.scene.floors[0].rooms[0].name,
      ).not.toBe("Our bedroom");
    });

    it("blank homes start with one empty floor; reload restores the exact plan", async () => {
      const home = await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "Blank" })
        .expect(201);
      const designId = home.body.designs[0].id;
      const blank = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
      expect(blank.body.scene.floors[0]).toMatchObject({
        ceilingHeight: 2700,
        walls: [],
        rooms: [],
      });

      const scene = roomScene();
      await ctx.http
        .put(`/v1/designs/${designId}/scene`)
        .set(auth(user))
        .send({ scene, baseRevision: 1 })
        .expect(200);
      const again = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
      expect(again.body.scene).toEqual(scene);

      const list = await ctx.http.get("/v1/homes").set(auth(user)).expect(200);
      expect(list.body[0]).toMatchObject({
        id: home.body.id,
        designs: [{ areaMm2: 15_120_000, roomCount: 1 }],
      });
    });

    it("detects concurrent edits (optimistic locking)", async () => {
      const home = await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "Shared" })
        .expect(201);
      const designId = home.body.designs[0].id;
      await ctx.http
        .put(`/v1/designs/${designId}/scene`)
        .set(auth(user))
        .send({ scene: roomScene(), baseRevision: 1 })
        .expect(200);
      const stale = await ctx.http
        .put(`/v1/designs/${designId}/scene`)
        .set(auth(user))
        .send({ scene: roomScene(5000), baseRevision: 1 })
        .expect(409);
      expect(stale.body.error).toMatchObject({
        code: "REVISION_CONFLICT",
        details: { revision: 2 },
      });
    });

    it("rejects invalid scenes with the failing paths", async () => {
      const home = await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "Bad" })
        .expect(201);
      const scene = roomScene();
      scene.floors[0]!.walls[0]!.thickness = 150.5;
      const res = await ctx.http
        .put(`/v1/designs/${home.body.designs[0].id}/scene`)
        .set(auth(user))
        .send({ scene, baseRevision: 1 })
        .expect(400);
      expect(res.body.error.code).toBe("SCENE_INVALID");
      expect(res.body.error.details[0].path).toBe("floors.0.walls.0.thickness");
    });

    it("accepts large scenes (beyond the default 100 kB body limit)", async () => {
      const home = await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "Big" })
        .expect(201);
      const scene = roomScene();
      // ~400 kB: many short walls.
      for (let i = 0; i < 4000; i++) {
        scene.floors[0]!.walls.push({
          id: `x${i}`,
          a: [i * 10, 10_000],
          b: [i * 10 + 5, 10_000],
          thickness: 100,
        });
      }
      await ctx.http
        .put(`/v1/designs/${home.body.designs[0].id}/scene`)
        .set(auth(user))
        .send({ scene, baseRevision: 1 })
        .expect(200);
    });

    it("homes and designs are private (404 for others), and can be renamed and deleted", async () => {
      const home = await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "Private" })
        .expect(201);
      const designId = home.body.designs[0].id;
      const other = await register(ctx);
      await ctx.http.get(`/v1/homes/${home.body.id}`).set(auth(other)).expect(404);
      await ctx.http.get(`/v1/designs/${designId}`).set(auth(other)).expect(404);
      await ctx.http
        .put(`/v1/designs/${designId}/scene`)
        .set(auth(other))
        .send({ scene: roomScene(), baseRevision: 1 })
        .expect(404);
      await ctx.http.get("/v1/homes").expect(401);

      const renamed = await ctx.http
        .patch(`/v1/homes/${home.body.id}`)
        .set(auth(user))
        .send({ name: "Renamed" })
        .expect(200);
      expect(renamed.body.name).toBe("Renamed");
      await ctx.http.delete(`/v1/homes/${home.body.id}`).set(auth(user)).expect(204);
      await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(404);
    });

    it("refuses unknown samples", async () => {
      await ctx.http
        .post("/v1/homes")
        .set(auth(user))
        .send({ name: "X", sampleSlug: "no-such-plan" })
        .expect(404);
    });
  });
});
