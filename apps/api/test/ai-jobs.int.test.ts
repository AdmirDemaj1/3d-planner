import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { PermanentFailure } from "../src/ai-jobs/ai-job-queue.js";
import { readStream } from "../src/ai-jobs/vision-client.js";
import {
  type SignedIn,
  type TestContext,
  WEB_ORIGIN,
  createTestApp,
  register,
} from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("fake png body"),
]);

/** A recognised 4.20 × 3.60 m room split in two, at 10 mm/px, as the vision service returns it. */
function recognition(withScale = true): Record<string, unknown> {
  const wall = (id: string, a: [number, number], b: [number, number], t = 15) => ({
    id,
    a,
    b,
    thicknessPx: t,
    confidence: 0.9,
  });
  return {
    imageWidth: 500,
    imageHeight: 420,
    imagePngBase64: Buffer.from("processed png").toString("base64"),
    wallThicknessPx: 15,
    walls: [
      wall("w1", [20, 20], [440, 20]),
      wall("w2", [440, 20], [440, 380]),
      wall("w3", [20, 380], [440, 380]),
      wall("w4", [20, 20], [20, 380]),
      wall("w5", [220, 20], [220, 380], 10),
    ],
    openings: [
      {
        id: "o1",
        wallId: "w5",
        type: "door",
        offsetPx: 100,
        widthPx: 90,
        swing: "in-left",
        confidence: 0.8,
      },
      { id: "o2", wallId: "w1", type: "window", offsetPx: 250, widthPx: 120, confidence: 0.75 },
    ],
    rooms: [
      {
        id: "r1",
        polygon: [
          [20, 20],
          [220, 20],
          [220, 380],
          [20, 380],
        ],
        type: "bedroom",
        name: "BEDROOM",
        confidence: 0.8,
      },
      {
        id: "r2",
        polygon: [
          [220, 20],
          [440, 20],
          [440, 380],
          [220, 380],
        ],
        type: "living",
        name: "LIVING",
        confidence: 0.8,
      },
    ],
    dimensions: [
      { text: "4.20", valueMm: 4200, a: [20, 5], b: [440, 5], lengthPx: 420, mmPerPx: 10 },
    ],
    scale: withScale
      ? { mmPerPx: 10, source: "dimension_text", confidence: 0.95, samples: 3 }
      : null,
    warnings: withScale ? [] : ["llm_unavailable", "scale_unknown"],
    llm: withScale
      ? { model: "claude-opus-5-5", inputTokens: 3000, outputTokens: 400, costUsd: 0.02 }
      : null,
    sourceTransform: [
      [1, 0, -10],
      [0, 1, -10],
    ],
  };
}

describe("AI jobs: floor plan upload and recognition (integration)", () => {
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

  const upload = (s: SignedIn, file: Buffer = PNG, name = "plan.png") =>
    ctx.http.post("/v1/ai-jobs/plan-recognition").set(auth(s)).attach("file", file, name);

  it("upload → queued job → progress → result; owner-only access; accept creates a calibrated home", async () => {
    const created = await upload(user, PNG, "my flat.png").expect(202);
    expect(created.body).toMatchObject({
      type: "plan_recognition",
      status: "queued",
      progress: 0,
      inputName: "my flat.png",
      result: null,
    });
    const id = created.body.id as string;
    expect(ctx.aiQueue.enqueued).toContain(id);
    expect([...ctx.storage.objects.keys()].some((k) => k.endsWith(`${id}/source.png`))).toBe(true);

    // Other users cannot see the job.
    await ctx.http.get(`/v1/ai-jobs/${id}`).set(auth(other)).expect(404);

    ctx.vision.script.push({
      kind: "result",
      result: recognition(),
      progress: [
        ["walls", 0.2],
        ["reading_text", 0.45],
      ],
    });
    await ctx.aiQueue.run(id);
    expect(ctx.vision.received.at(-1)).toEqual(PNG);

    const done = await ctx.http.get(`/v1/ai-jobs/${id}`).set(auth(user)).expect(200);
    expect(done.body).toMatchObject({
      status: "succeeded",
      progress: 1,
      stage: "done",
      error: null,
    });
    expect(done.body.result.walls).toHaveLength(5);
    expect(done.body.result.imagePngBase64).toBeUndefined();
    const row = await ctx.prisma.aiJob.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ llmModel: "claude-opus-5-5", llmInputTokens: 3000, attempts: 1 });
    expect(Number(row.costUsd)).toBe(0.02);

    const image = await ctx.http.get(`/v1/ai-jobs/${id}/image`).set(auth(user)).expect(200);
    expect(image.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(image.body).toString()).toBe("processed png");
    await ctx.http.get(`/v1/ai-jobs/${id}/image`).set(auth(other)).expect(404);

    // Accept with the proposed scale: walls in mm, openings placed, rooms named.
    const home = await ctx.http
      .post(`/v1/ai-jobs/${id}/accept`)
      .set(auth(user))
      .send({ name: "Uploaded flat", mmPerPx: 10, calibrationSource: "dimension_text" })
      .expect(201);
    expect(home.body).toMatchObject({ name: "Uploaded flat", source: "upload" });
    const designId = home.body.designs[0].id as string;
    expect(home.body.designs[0].roomCount).toBe(2);
    const design = await ctx.http.get(`/v1/designs/${designId}`).set(auth(user)).expect(200);
    const floor = design.body.scene.floors[0];
    expect(floor.calibration).toEqual({ mmPerPx: 10, source: "dimension_text" });
    expect(floor.walls[0]).toEqual({ id: "w1", a: [200, 200], b: [4400, 200], thickness: 150 });
    expect(floor.openings.map((o: { type: string }) => o.type).sort()).toEqual(["door", "window"]);
    expect(floor.rooms.map((r: { name: string }) => r.name).sort()).toEqual(["BEDROOM", "LIVING"]);

    // Accepting twice is refused.
    await ctx.http
      .post(`/v1/ai-jobs/${id}/accept`)
      .set(auth(user))
      .send({ name: "Again", mmPerPx: 10, calibrationSource: "dimension_text" })
      .expect(409);
    const accepted = await ctx.http.get(`/v1/ai-jobs/${id}`).set(auth(user)).expect(200);
    expect(accepted.body.acceptedHomeId).toBe(home.body.id);
  });

  it("every plan must be calibrated: no scale, implausible scale or a line without a length is refused", async () => {
    const { body } = await upload(user).expect(202);
    ctx.vision.script.push({ kind: "result", result: recognition(false) });
    await ctx.aiQueue.run(body.id);
    const job = await ctx.http.get(`/v1/ai-jobs/${body.id}`).set(auth(user)).expect(200);
    expect(job.body.result.scale).toBeNull();
    expect(job.body.result.warnings).toContain("scale_unknown");

    const accept = (b: Record<string, unknown>) =>
      ctx.http
        .post(`/v1/ai-jobs/${body.id}/accept`)
        .set(auth(user))
        .send({ name: "Flat", ...b });
    await accept({ calibrationSource: "user_line" }).expect(400);
    await accept({ mmPerPx: 0.01, calibrationSource: "user_line", referenceMm: 900 }).expect(400);
    await accept({ mmPerPx: 10, calibrationSource: "user_line" }).expect(400); // no referenceMm
    // The user calibrated with a 900 mm door and removed the partition.
    const home = await accept({
      mmPerPx: 12.5,
      calibrationSource: "user_line",
      referenceMm: 900,
      excludeWallIds: ["w5"],
    }).expect(201);
    expect(home.body.designs[0].roomCount).toBe(1);
    expect(home.body.designs[0].areaMm2).toBe(5250 * 4500);
  });

  it("bad files fail fast; service outages retry, then fail with a clear error", async () => {
    await upload(user, Buffer.from("plain text"), "notes.txt").expect(400);
    await ctx.http.post("/v1/ai-jobs/plan-recognition").set(auth(user)).expect(400);
    await ctx.http.post("/v1/ai-jobs/plan-recognition").attach("file", PNG, "x.png").expect(401);

    const bad = await upload(user).expect(202);
    ctx.vision.script.push({
      kind: "input-error",
      code: "UNREADABLE_IMAGE",
      message: "The file could not be read as an image.",
    });
    await expect(ctx.aiQueue.run(bad.body.id)).rejects.toBeInstanceOf(PermanentFailure);
    const failed = await ctx.http.get(`/v1/ai-jobs/${bad.body.id}`).set(auth(user)).expect(200);
    expect(failed.body).toMatchObject({ status: "failed", error: { code: "UNREADABLE_IMAGE" } });

    const flaky = await upload(user).expect(202);
    ctx.vision.script.push({ kind: "down" }, { kind: "down" }, { kind: "down" });
    await expect(ctx.aiQueue.run(flaky.body.id, 1)).rejects.toThrow(/ECONNREFUSED/);
    let state = await ctx.http.get(`/v1/ai-jobs/${flaky.body.id}`).set(auth(user)).expect(200);
    expect(state.body).toMatchObject({ status: "running", stage: "retrying" });
    await expect(ctx.aiQueue.run(flaky.body.id, 2)).rejects.toThrow();
    await expect(ctx.aiQueue.run(flaky.body.id, 3)).rejects.toThrow();
    state = await ctx.http.get(`/v1/ai-jobs/${flaky.body.id}`).set(auth(user)).expect(200);
    expect(state.body).toMatchObject({ status: "failed", error: { code: "SERVICE_UNAVAILABLE" } });

    // Invalid output from the service is never stored (rule 4).
    const odd = await upload(user).expect(202);
    ctx.vision.script.push({
      kind: "result",
      result: { ...recognition(), walls: [{ id: "w1", a: ["x", 0] }] },
    });
    await expect(ctx.aiQueue.run(odd.body.id)).rejects.toBeInstanceOf(PermanentFailure);
    const invalid = await ctx.prisma.aiJob.findUniqueOrThrow({ where: { id: odd.body.id } });
    expect(invalid).toMatchObject({ status: "failed", errorCode: "INVALID_RESULT", result: null });
  });

  it("limits AI jobs per user per hour", async () => {
    const heavy = await register(ctx);
    await ctx.prisma.aiJob.createMany({
      data: Array.from({ length: 20 }, () => ({
        userId: heavy.userId,
        type: "plan_recognition" as const,
      })),
    });
    const res = await upload(heavy).expect(429);
    expect(res.body.error.code).toBe("RATE_LIMITED");
  });

  it("streams progress to the owner over the WebSocket", async () => {
    await ctx.app.listen(0);
    const port = (ctx.app.getHttpServer().address() as AddressInfo).port;
    const { body } = await upload(user).expect(202);

    const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { Origin: WEB_ORIGIN } });
    const messages: { type: string; job?: { status: string; progress: number; stage: string } }[] =
      [];
    ws.on("message", (m) => messages.push(JSON.parse(m.toString())));
    await new Promise((resolve) => ws.once("open", resolve));
    const waitFor = async (pred: () => boolean) => {
      for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 20));
      expect(pred()).toBe(true);
    };

    ws.send(JSON.stringify({ type: "subscribe", jobId: body.id }));
    await waitFor(() => messages.some((m) => m.type === "error"));
    ws.send(JSON.stringify({ type: "auth", token: user.token }));
    await waitFor(() => messages.some((m) => m.type === "ready"));
    ws.send(JSON.stringify({ type: "subscribe", jobId: body.id }));
    await waitFor(() => messages.some((m) => m.type === "job"));
    expect(messages.find((m) => m.type === "job")!.job!.status).toBe("queued");

    ctx.vision.script.push({
      kind: "result",
      result: recognition(),
      progress: [
        ["walls", 0.2],
        ["rooms", 0.35],
      ],
    });
    await ctx.aiQueue.run(body.id);
    await waitFor(() => messages.some((m) => m.job?.status === "succeeded"));
    const stages = messages.filter((m) => m.type === "job").map((m) => m.job!.stage);
    expect(stages).toEqual(expect.arrayContaining(["starting", "walls", "done"]));

    // Someone else cannot subscribe to the job.
    const spy = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, { headers: { Origin: WEB_ORIGIN } });
    const spyMessages: { type: string; code?: string }[] = [];
    spy.on("message", (m) => spyMessages.push(JSON.parse(m.toString())));
    await new Promise((resolve) => spy.once("open", resolve));
    spy.send(JSON.stringify({ type: "auth", token: other.token }));
    await waitFor(() => spyMessages.some((m) => m.type === "ready"));
    spy.send(JSON.stringify({ type: "subscribe", jobId: body.id }));
    await waitFor(() => spyMessages.some((m) => m.code === "NOT_FOUND"));

    // Other sites cannot open the socket at all.
    const foreign = new WebSocket(`ws://127.0.0.1:${port}/v1/ws`, {
      headers: { Origin: "https://evil.example" },
    });
    const rejected = await new Promise<boolean>((resolve) => {
      foreign.once("error", () => resolve(true));
      foreign.once("open", () => resolve(false));
    });
    expect(rejected).toBe(true);
    ws.close();
    spy.close();
  });
});

describe("vision NDJSON stream", () => {
  const stream = (text: string[]) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const t of text) controller.enqueue(new TextEncoder().encode(t));
        controller.close();
      },
    });

  it("reads progress lines split across chunks and returns the result", async () => {
    const seen: [string, number][] = [];
    const result = await readStream(
      stream([
        '{"type":"progress","stage":"wa',
        'lls","progress":0.2}\n{"type":"result","result":{"ok":1}}\n',
      ]),
      (s, p) => void seen.push([s, p]),
    );
    expect(seen).toEqual([["walls", 0.2]]);
    expect(result).toEqual({ ok: 1 });
  });

  it("turns an error line into an input error and a cut stream into a retryable error", async () => {
    await expect(
      readStream(stream(['{"type":"error","code":"BLANK_IMAGE","message":"blank"}\n']), () => {}),
    ).rejects.toMatchObject({ code: "BLANK_IMAGE" });
    await expect(
      readStream(stream(['{"type":"progress","stage":"walls","progress":0.2}\n']), () => {}),
    ).rejects.toThrow(/without a result/);
  });
});
