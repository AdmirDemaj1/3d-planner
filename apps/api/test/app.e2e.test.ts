import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiClientService } from "../src/ai/ai-client.service.js";
import { AppModule } from "../src/app.module.js";
import { configureApp } from "../src/bootstrap.js";
import { PrismaService } from "../src/prisma/prisma.service.js";
import { AssetJobs } from "../src/queue/asset-jobs.js";
import { SearchService } from "../src/search/search.service.js";

const prisma = {
  ping: vi.fn(),
  $disconnect: vi.fn(),
  asset3D: { findMany: vi.fn().mockResolvedValue([]) },
};
const ai = { ping: vi.fn() };

describe("API (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(AiClientService)
      .useValue(ai)
      .overrideProvider(AssetJobs)
      .useValue({ enqueue: vi.fn(), onResult: vi.fn(), lookup: vi.fn() })
      .overrideProvider(SearchService)
      .useValue({
        onApplicationBootstrap: vi.fn(),
        reindexProduct: vi.fn(),
        onProductChanged: vi.fn(),
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.ping.mockResolvedValue(undefined);
    ai.ping.mockResolvedValue(undefined);
  });

  it("GET /health returns liveness without touching dependencies", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.body).toMatchObject({ status: "ok", service: "api" });
    expect(prisma.ping).not.toHaveBeenCalled();
  });

  it("GET /health/ready is 200 when database and AI service are up", async () => {
    const res = await request(app.getHttpServer()).get("/health/ready").expect(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.checks.database.status).toBe("up");
    expect(res.body.checks.ai.status).toBe("up");
  });

  it("GET /health/ready is 503 and names the failing dependency", async () => {
    prisma.ping.mockRejectedValue(new Error("connection refused"));
    const res = await request(app.getHttpServer()).get("/health/ready").expect(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.checks.database.status).toBe("down");
    expect(res.body.checks.ai.status).toBe("up");
  });

  it("unknown routes use the standard error envelope with a request id", async () => {
    const res = await request(app.getHttpServer()).get("/v1/does-not-exist").expect(404);
    expect(res.body).toEqual({
      statusCode: 404,
      error: {
        code: "NOT_FOUND",
        message: expect.any(String),
        requestId: res.headers["x-request-id"],
      },
    });
  });

  it("echoes a well-formed incoming x-request-id and replaces a malformed one", async () => {
    const ok = await request(app.getHttpServer()).get("/health").set("x-request-id", "abc-123");
    expect(ok.headers["x-request-id"]).toBe("abc-123");
    const bad = await request(app.getHttpServer())
      .get("/health")
      .set("x-request-id", "<script>alert(1)</script>");
    expect(bad.headers["x-request-id"]).not.toContain("<");
  });

  it("business routes are under /v1, health is not", async () => {
    await request(app.getHttpServer()).get("/v1/health").expect(404);
  });
});
