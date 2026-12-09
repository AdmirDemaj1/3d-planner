import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type SignedIn, type TestContext, createTestApp, register } from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("photo")]);

interface Fixture {
  measurement: { kind: "wall_length"; mm: number; wall: number };
  photos: {
    camera: { f: number; cx: number; cy: number; rWc: number[][] };
    floor: [number, number][];
    wall: number;
    ceiling: { corner: number; point: [number, number] } | null;
  }[];
  expected: { widthMm: number; depthMm: number; ceilingMm: number | null };
}
// A rendered room with known cameras (written by services/vision tests).
const fixture = JSON.parse(
  readFileSync(
    new URL("../../../packages/geometry/fixtures/photo-room.json", import.meta.url),
    "utf8",
  ),
) as Fixture;

/** What the vision service returns for the fixture's photos, in wall order 0–3. */
function analysis(withStyle: boolean): Record<string, unknown> {
  const byWall = new Map(fixture.photos.map((p) => [p.wall, p]));
  return {
    photos: [0, 1, 2, 3].map((wall) => {
      const p = byWall.get(wall);
      return {
        index: wall,
        width: 1200,
        height: 900,
        imageJpegBase64: Buffer.from(`photo ${wall}`).toString("base64"),
        f: p?.camera.f ?? null,
        cx: p?.camera.cx ?? null,
        cy: p?.camera.cy ?? null,
        rWc: p?.camera.rWc ?? null,
        confidence: p ? 1 : 0,
        focalSource: p ? "vanishing_points" : null,
        error: p ? null : "NO_VERTICALS",
      };
    }),
    style: withStyle
      ? {
          summary: "Scandinavian, light oak, white walls",
          styles: ["scandinavian"],
          colours: ["white", "oak"],
          materials: ["oak"],
          existingItems: ["bed"],
        }
      : null,
    warnings: withStyle ? [] : ["llm_unavailable"],
    llm: withStyle
      ? { model: "claude-opus-5-5", inputTokens: 8000, outputTokens: 300, costUsd: 0.04 }
      : null,
  };
}

const taps = () =>
  fixture.photos.map((p) => ({ photo: p.wall, floor: p.floor, ceiling: p.ceiling }));

describe("room photos → true-scale room (integration)", () => {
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

  const upload = (s: SignedIn, n = 4) => {
    let req = ctx.http.post("/v1/ai-jobs/room-photos").set(auth(s));
    for (let i = 0; i < n; i++) req = req.attach("photos", JPEG, `wall-${i}.jpg`);
    return req;
  };

  it("upload → analysis → taps + one measurement → a home with the reconstructed room", async () => {
    const created = await upload(user).expect(202);
    expect(created.body).toMatchObject({
      type: "room_reconstruction",
      status: "queued",
      inputName: "4 photos",
    });
    ctx.vision.script.push({
      kind: "result",
      result: analysis(true),
      progress: [["cameras", 0.3]],
    });
    await ctx.aiQueue.run(created.body.id);
    expect(ctx.vision.receivedPhotos.at(-1)).toHaveLength(4);

    const job = await ctx.http.get(`/v1/ai-jobs/${created.body.id}`).set(auth(user)).expect(200);
    expect(job.body.status).toBe("succeeded");
    expect(job.body.result.photos[0].imageJpegBase64).toBeUndefined();
    expect(job.body.result.style.summary).toBe("Scandinavian, light oak, white walls");
    const photo = await ctx.http
      .get(`/v1/ai-jobs/${created.body.id}/photos/1`)
      .set(auth(user))
      .expect(200);
    expect(Buffer.from(photo.body).toString()).toBe("photo 1");
    await ctx.http.get(`/v1/ai-jobs/${created.body.id}/photos/1`).set(auth(other)).expect(404);
    await ctx.http.get(`/v1/ai-jobs/${created.body.id}/photos/9`).set(auth(user)).expect(404);

    const home = await ctx.http
      .post(`/v1/ai-jobs/${created.body.id}/accept-room`)
      .set(auth(user))
      .send({
        name: "Our bedroom",
        roomType: "bedroom",
        taps: taps(),
        measurement: fixture.measurement,
        style: { summary: "Japandi, oak and linen", styles: ["japandi"] },
        keepItems: [{ name: "Our bed", widthMm: 1600, depthMm: 2050, heightMm: 450 }],
      })
      .expect(201);
    expect(home.body).toMatchObject({ name: "Our bedroom", source: "photos" });
    const design = await ctx.http
      .get(`/v1/designs/${home.body.designs[0].id}`)
      .set(auth(user))
      .expect(200);
    const floor = design.body.scene.floors[0];
    const { widthMm, depthMm, ceilingMm } = fixture.expected;
    expect(floor.walls[0]).toMatchObject({ a: [0, 0], b: [widthMm, 0] });
    expect(floor.walls[1]).toMatchObject({ a: [widthMm, 0], b: [widthMm, depthMm] });
    expect(floor.ceilingHeight).toBe(ceilingMm);
    expect(floor.rooms[0]).toMatchObject({
      type: "bedroom",
      style: { summary: "Japandi, oak and linen" },
    });
    // The kept bed is in the design (as the user's own item) and in their library.
    expect(floor.items[0].custom).toMatchObject({
      name: "Our bed",
      widthMm: 1600,
      placement: "floor",
    });
    const mine = await ctx.http.get("/v1/my-items").set(auth(user)).expect(200);
    expect(mine.body.map((i: { name: string }) => i.name)).toContain("Our bed");
    expect(floor.items[0].custom.ownItemId).toBe(
      mine.body.find((i: { name: string }) => i.name === "Our bed").id,
    );

    await ctx.http
      .post(`/v1/ai-jobs/${created.body.id}/accept-room`)
      .set(auth(user))
      .send({ name: "Again", roomType: "bedroom", taps: taps(), measurement: fixture.measurement })
      .expect(409);
  });

  it("requires a measurement and usable taps; bad uploads are refused", async () => {
    await upload(user, 0).expect(400);
    await upload(user, 7).expect(400);
    await ctx.http
      .post("/v1/ai-jobs/room-photos")
      .set(auth(user))
      .attach("photos", Buffer.from("text"), "x.jpg")
      .expect(400);

    const { body } = await upload(user).expect(202);
    ctx.vision.script.push({ kind: "result", result: analysis(false) });
    await ctx.aiQueue.run(body.id);
    const accept = (b: Record<string, unknown>) =>
      ctx.http
        .post(`/v1/ai-jobs/${body.id}/accept-room`)
        .set(auth(user))
        .send({ name: "Room", roomType: "living", ...b });
    // No measurement, a silly one, or corners on only one wall direction.
    await accept({ taps: taps() }).expect(400);
    await accept({ taps: taps(), measurement: { kind: "wall_length", mm: 10, wall: 0 } }).expect(
      400,
    );
    const oneDirection = taps().filter((t) => t.photo % 2 === 0);
    const res = await accept({ taps: oneDirection, measurement: fixture.measurement }).expect(400);
    expect(res.body.error.details).toEqual({ reason: "WALLS_MISSING" });
    // Ceiling height as the measurement works when a ceiling corner was tapped.
    const home = await accept({
      taps: taps(),
      measurement: { kind: "ceiling_height", mm: fixture.expected.ceilingMm ?? 2700 },
    }).expect(201);
    expect(home.body.designs[0].roomCount).toBe(1);
  });
});
