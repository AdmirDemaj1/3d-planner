import type { AssetJobResult } from "@homecraft/jobs";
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

/** Smallest byte sequence our upload check accepts as GLB (the worker does the real validation). */
const GLB = Buffer.concat([Buffer.from("glTF"), Buffer.from([2, 0, 0, 0, 12, 0, 0, 0])]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const SOFA_VARIANT = {
  sku: "SOFA-GRY",
  nameEn: "Grey",
  nameAr: "رمادي",
  priceMinor: 299_900,
  stock: 5,
  widthMm: 2000,
  depthMm: 900,
  heightMm: 850,
  seatHeightMm: 450,
};

function readyResult(
  assetId: string,
  measured = { width: 2010, depth: 900, height: 850 },
): AssetJobResult {
  return {
    status: "ready",
    measuredMm: measured,
    optimizedKey: `assets/${assetId}/lod0.glb`,
    optimizedBytes: 1234,
    lodKeys: [0, 1, 2].map((i) => `assets/${assetId}/lod${i}.glb`),
    report: {
      validation: { errors: 0, warnings: 0, messages: [] },
      deviation: { width: 0.005, depth: 0, height: 0 },
      checks: [{ code: "scale.within_tolerance", ok: true, message: "ok" }],
      hints: [],
      timingsMs: {},
    },
  };
}

describe("catalog and 3D assets (integration, real Postgres)", () => {
  let ctx: TestContext;
  let admin: SignedIn;
  let categoryId: string;
  let n = 0;
  const sku = () => `SKU-${Date.now()}-${n++}`;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await createAdmin(ctx);
    const categories = await ctx.http.get("/v1/categories").expect(200);
    categoryId = categories.body.find((c: { slug: string }) => c.slug === "sofas-armchairs").id;
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  async function product(title = "Oslo 3-seat sofa") {
    const res = await ctx.http
      .post("/v1/admin/products")
      .set(auth(admin))
      .send({
        categoryId,
        titleEn: title,
        titleAr: "كنبة أوسلو",
        styleTags: ["Scandinavian", " minimal ", "scandinavian"],
      })
      .expect(201);
    return res.body as { id: string; slug: string; vendorId: string; styleTags: string[] };
  }

  async function productWithVariant() {
    const p = await product();
    const res = await ctx.http
      .post(`/v1/admin/products/${p.id}/variants`)
      .set(auth(admin))
      .send({ ...SOFA_VARIANT, sku: sku() })
      .expect(201);
    return { productId: p.id, variantId: res.body.variants[0].id as string };
  }

  async function upload(variantId: string) {
    const res = await ctx.http
      .post(`/v1/admin/variants/${variantId}/model`)
      .set(auth(admin))
      .attach("model", GLB, "sofa.glb")
      .expect(202);
    return res.body as { id: string; status: string };
  }

  const getProduct = (id: string) =>
    ctx.http.get(`/v1/admin/products/${id}`).set(auth(admin)).expect(200);

  describe("categories", () => {
    it("serves the 21 seeded launch categories publicly, with en/ar names and placement rules", async () => {
      const res = await ctx.http.get("/v1/categories").expect(200);
      expect(res.body).toHaveLength(21);
      expect(res.body[0]).toMatchObject({
        slug: "beds-mattresses",
        nameEn: "Beds & mattresses",
        placement: "floor",
      });
      const lighting = res.body.find((c: { slug: string }) => c.slug === "lighting");
      expect(lighting).toMatchObject({ nameAr: "الإضاءة", placement: "ceiling" });
    });
  });

  describe("permissions", () => {
    it("admin catalog routes are admin-only", async () => {
      const shopper = await register(ctx);
      await ctx.http.get("/v1/admin/products").expect(401);
      await ctx.http.get("/v1/admin/products").set(auth(shopper)).expect(403);
      await ctx.http.post("/v1/admin/products").set(auth(shopper)).send({}).expect(403);
    });
  });

  describe("products", () => {
    it("creates draft products for the house vendor with unique slugs and normalised tags", async () => {
      const a = await product("Oslo sofa");
      const b = await product("Oslo sofa");
      expect(a.vendorId).toBe(HOUSE_VENDOR_ID);
      expect(a.slug).toBe("oslo-sofa");
      expect(b.slug).toMatch(/^oslo-sofa-[0-9a-f]{6}$/);
      expect(a.styleTags).toEqual(["scandinavian", "minimal"]);
    });

    it("rejects unknown categories", async () => {
      await ctx.http
        .post("/v1/admin/products")
        .set(auth(admin))
        .send({
          categoryId: "019b0000-0000-7000-8000-00000000dead",
          titleEn: "X sofa",
          titleAr: "كنبة",
        })
        .expect(400);
    });

    it("can only be published with at least one variant", async () => {
      const p = await product();
      await ctx.http
        .patch(`/v1/admin/products/${p.id}`)
        .set(auth(admin))
        .send({ status: "published" })
        .expect(400);
      await ctx.http
        .post(`/v1/admin/products/${p.id}/variants`)
        .set(auth(admin))
        .send({ ...SOFA_VARIANT, sku: sku() })
        .expect(201);
      const res = await ctx.http
        .patch(`/v1/admin/products/${p.id}`)
        .set(auth(admin))
        .send({ status: "published" })
        .expect(200);
      expect(res.body.status).toBe("published");
      const list = await ctx.http
        .get("/v1/admin/products?status=published&pageSize=100")
        .set(auth(admin))
        .expect(200);
      expect(list.body.items.map((i: { id: string }) => i.id)).toContain(p.id);
    });
  });

  describe("variants: dimensions are mandatory integer millimetres (rule 1)", () => {
    it("rejects missing, zero, fractional and oversized dimensions", async () => {
      const p = await product();
      const post = (body: object) =>
        ctx.http.post(`/v1/admin/products/${p.id}/variants`).set(auth(admin)).send(body);
      const { widthMm: _w, ...noWidth } = SOFA_VARIANT;

      const missing = await post({ ...noWidth, sku: sku() }).expect(400);
      expect(missing.body.error.details.map((d: { field: string }) => d.field)).toContain(
        "widthMm",
      );
      await post({ ...SOFA_VARIANT, sku: sku(), widthMm: 0 }).expect(400);
      await post({ ...SOFA_VARIANT, sku: sku(), depthMm: 899.5 }).expect(400);
      await post({ ...SOFA_VARIANT, sku: sku(), heightMm: 25_000 }).expect(400);
      await post({ ...SOFA_VARIANT, sku: sku(), seatHeightMm: 900 }).expect(400);
      await post({ ...SOFA_VARIANT, sku: sku(), priceMinor: 10.5 }).expect(400);
    });

    it("rejects duplicate SKUs with 409", async () => {
      const p = await product();
      const s = sku();
      await ctx.http
        .post(`/v1/admin/products/${p.id}/variants`)
        .set(auth(admin))
        .send({ ...SOFA_VARIANT, sku: s })
        .expect(201);
      const res = await ctx.http
        .post(`/v1/admin/products/${p.id}/variants`)
        .set(auth(admin))
        .send({ ...SOFA_VARIANT, sku: s })
        .expect(409);
      expect(res.body.error.code).toBe("CONFLICT");
    });
  });

  describe("3D model pipeline (API side)", () => {
    it("accepts only .glb uploads", async () => {
      const { variantId } = await productWithVariant();
      await ctx.http
        .post(`/v1/admin/variants/${variantId}/model`)
        .set(auth(admin))
        .attach("model", Buffer.from('{"asset":{}}'), "sofa.gltf")
        .expect(415);
    });

    it("stores the upload, queues a job with the declared size, and activates a model that passes", async () => {
      const { productId, variantId } = await productWithVariant();
      const asset = await upload(variantId);
      expect(asset.status).toBe("processing");

      const job = ctx.jobs.enqueued.find((j) => j.assetId === asset.id)!;
      expect(job.declaredMm).toEqual({ width: 2000, depth: 900, height: 850 });
      expect(job.outputPrefix).toBe(`assets/${asset.id}/`);
      expect(ctx.storage.objects.get(job.sourceKey)?.contentType).toBe("model/gltf-binary");

      // The worker finishes: outputs exist in storage, result is delivered.
      for (let i = 0; i < 3; i++)
        await ctx.storage.put(`assets/${asset.id}/lod${i}.glb`, GLB, "model/gltf-binary");
      await ctx.jobs.complete(asset.id, { kind: "result", result: readyResult(asset.id) });

      const variant = (await getProduct(productId)).body.variants[0];
      expect(variant.activeAsset).toMatchObject({
        id: asset.id,
        status: "ready",
        measuredMm: { width: 2010, depth: 900, height: 850 },
        lodUrls: [0, 1, 2].map((i) => `/v1/assets/${asset.id}/lod/${i}.glb`),
      });

      // Processed models are public and immutable-cacheable.
      const glb = await ctx.http.get(`/v1/assets/${asset.id}/lod/0.glb`).expect(200);
      expect(glb.headers["content-type"]).toBe("model/gltf-binary");
      expect(glb.headers["cache-control"]).toContain("immutable");
      await ctx.http.get(`/v1/assets/${asset.id}/lod/7.glb`).expect(404);
    });

    it("a rejected upload is reported but keeps the previous model active", async () => {
      const { productId, variantId } = await productWithVariant();
      const first = await upload(variantId);
      await ctx.jobs.complete(first.id, { kind: "result", result: readyResult(first.id) });

      const second = await upload(variantId);
      await ctx.jobs.complete(second.id, {
        kind: "result",
        result: {
          status: "rejected",
          reason:
            "The model does not match the declared size within ±2.0%: width is 2200 mm, declared 2000 mm (+10.0%).",
          measuredMm: { width: 2200, depth: 990, height: 935 },
          lodKeys: [],
          report: { ...readyResult(second.id).report, hints: ["uniformly larger"] },
        },
      });

      const variant = (await getProduct(productId)).body.variants[0];
      expect(variant.activeAsset.id).toBe(first.id);
      expect(variant.latestAsset).toMatchObject({ id: second.id, status: "rejected", lodUrls: [] });
      expect(variant.latestAsset.error).toMatch(/\+10\.0%/);
      // Rejected models are never served.
      await ctx.http.get(`/v1/assets/${second.id}/lod/0.glb`).expect(404);
    });

    it("changing a variant's size deactivates its model and re-checks the same source", async () => {
      const { productId, variantId } = await productWithVariant();
      const original = await upload(variantId);
      const originalJob = ctx.jobs.enqueued.find((j) => j.assetId === original.id)!;

      const res = await ctx.http
        .patch(`/v1/admin/variants/${variantId}`)
        .set(auth(admin))
        .send({ widthMm: 2200 })
        .expect(200);
      expect(res.body.variants[0].activeAsset).toBeNull();

      const recheck = ctx.jobs.enqueued.at(-1)!;
      expect(recheck.assetId).not.toBe(original.id);
      expect(recheck.sourceKey).toBe(originalJob.sourceKey);
      expect(recheck.declaredMm.width).toBe(2200);

      // A late result for the old size must not activate (it was normalised to 2000 mm).
      await ctx.jobs.complete(original.id, { kind: "result", result: readyResult(original.id) });
      expect((await getProduct(productId)).body.variants[0].activeAsset).toBeNull();

      await ctx.jobs.complete(recheck.assetId, {
        kind: "result",
        result: readyResult(recheck.assetId, { width: 2200, depth: 900, height: 850 }),
      });
      expect((await getProduct(productId)).body.variants[0].activeAsset.id).toBe(recheck.assetId);
    });

    it("records infrastructure failures and ignores duplicate deliveries", async () => {
      const { variantId } = await productWithVariant();
      const asset = await upload(variantId);
      await ctx.jobs.complete(asset.id, { kind: "failed", error: "S3 timeout" });
      await ctx.jobs.complete(asset.id, { kind: "result", result: readyResult(asset.id) });
      const res = await ctx.http.get(`/v1/admin/assets/${asset.id}`).set(auth(admin)).expect(200);
      expect(res.body).toMatchObject({ status: "failed", error: "Processing failed: S3 timeout" });
    });
  });

  describe("media", () => {
    it("stores product images and serves them publicly", async () => {
      const p = await product();
      await ctx.http
        .post(`/v1/admin/products/${p.id}/media`)
        .set(auth(admin))
        .attach("image", Buffer.from("not an image"), "x.png")
        .expect(415);
      const res = await ctx.http
        .post(`/v1/admin/products/${p.id}/media`)
        .set(auth(admin))
        .field("altEn", "Front view")
        .attach("image", PNG, "front.png")
        .expect(201);
      const media = res.body.media[0];
      expect(media).toMatchObject({ contentType: "image/png", altEn: "Front view" });
      const img = await ctx.http.get(media.url).expect(200);
      expect(img.headers["content-type"]).toBe("image/png");
      await ctx.http.delete(`/v1/admin/media/${media.id}`).set(auth(admin)).expect(204);
      await ctx.http.get(media.url).expect(404);
    });
  });
});
