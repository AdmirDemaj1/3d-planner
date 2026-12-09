import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { INestApplication } from "@nestjs/common";
import { NotFoundException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { type JWTVerifyGetKey, SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import request from "supertest";
import { AppModule } from "../../src/app.module.js";
import { OAuthService } from "../../src/auth/oauth.service.js";
import { configureApp } from "../../src/bootstrap.js";
import { MailService } from "../../src/notifications/mail.service.js";
import type { RenderedMail } from "../../src/notifications/templates.js";
import { PrismaService } from "../../src/prisma/prisma.service.js";
import { SearchService } from "../../src/search/search.service.js";
import {
  type AssetOutcome,
  type AssetResultHandler,
  AssetJobs,
} from "../../src/queue/asset-jobs.js";
import type { AssetJobData } from "@homecraft/jobs";
import { StorageService } from "../../src/storage/storage.service.js";
import { type AiJobProcessor, AiJobQueue } from "../../src/ai-jobs/ai-job-queue.js";
import { VisionClient, VisionInputError } from "../../src/ai-jobs/vision-client.js";
import { DesignerClient } from "../../src/ai-jobs/designer-client.js";

export const WEB_ORIGIN = "http://localhost:3000";
export const PASSWORD = "correct horse battery staple";

/** Captures emails instead of sending them. */
export class FakeMail {
  readonly sent: { to: string; mail: RenderedMail }[] = [];
  async send(to: string, mail: RenderedMail): Promise<boolean> {
    this.sent.push({ to, mail });
    return true;
  }
  lastTo(to: string): RenderedMail | undefined {
    return this.sent.filter((m) => m.to === to).at(-1)?.mail;
  }
  /** Extracts the `token` query parameter from the last link sent to `to`. */
  tokenFor(to: string): string {
    const text = this.lastTo(to)?.text ?? "";
    const match = /[?&]token=([^\s&]+)/.exec(text);
    if (!match) throw new Error(`No token in last email to ${to}`);
    return decodeURIComponent(match[1]!);
  }
}

/** In-memory queue: records enqueued jobs; tests deliver worker results with `complete()`. */
export class FakeAssetJobs extends AssetJobs {
  readonly enqueued: AssetJobData[] = [];
  private handler: AssetResultHandler | null = null;
  async enqueue(data: AssetJobData): Promise<void> {
    this.enqueued.push(data);
  }
  onResult(handler: AssetResultHandler): void {
    this.handler = handler;
  }
  async lookup(): Promise<AssetOutcome | null> {
    return null;
  }
  async complete(assetId: string, outcome: AssetOutcome): Promise<void> {
    await this.handler!(assetId, outcome);
  }
}

/** Records enqueued AI jobs; tests run attempts with `run()` (as the BullMQ worker would). */
export class FakeAiJobQueue extends AiJobQueue {
  readonly enqueued: string[] = [];
  private processor: AiJobProcessor | null = null;
  async enqueue(jobId: string): Promise<void> {
    this.enqueued.push(jobId);
  }
  process(processor: AiJobProcessor): void {
    this.processor = processor;
  }
  run(jobId: string, attempt = 1, final = attempt >= 3): Promise<void> {
    return this.processor!({ jobId, attempt, final });
  }
}

export type VisionScript =
  | { kind: "result"; result: Record<string, unknown>; progress?: [string, number][] }
  | { kind: "input-error"; code: string; message: string }
  | { kind: "down" };

/** Scripted vision service: returns the next scripted outcome for each call. */
export class FakeVisionClient extends VisionClient {
  readonly script: VisionScript[] = [];
  readonly received: Buffer[] = [];
  async recognizePlan(
    data: Buffer,
    onProgress: (stage: string, progress: number) => Promise<void> | void,
  ): Promise<Record<string, unknown>> {
    this.received.push(data);
    const next = this.script.shift();
    if (!next || next.kind === "down") throw new Error("connect ECONNREFUSED vision");
    if (next.kind === "input-error") throw new VisionInputError(next.code, next.message);
    for (const [stage, p] of next.progress ?? []) await onProgress(stage, p);
    return next.result;
  }
  readonly receivedPhotos: { data: Buffer; mime: string }[][] = [];
  async analyzeRoomPhotos(
    photos: { data: Buffer; mime: string }[],
    onProgress: (stage: string, progress: number) => Promise<void> | void,
  ): Promise<Record<string, unknown>> {
    this.receivedPhotos.push(photos);
    const next = this.script.shift();
    if (!next || next.kind === "down") throw new Error("connect ECONNREFUSED vision");
    if (next.kind === "input-error") throw new VisionInputError(next.code, next.message);
    for (const [stage, p] of next.progress ?? []) await onProgress(stage, p);
    return next.result;
  }
}

/** Scripted AI designer: records requests; `answer` builds the reply from the request. */
export class FakeDesignerClient extends DesignerClient {
  readonly requests: Record<string, unknown>[] = [];
  answer: (request: Record<string, unknown>) => Record<string, unknown> = () => ({});
  async design(
    request: Record<string, unknown>,
    onProgress: (stage: string, progress: number) => Promise<void> | void,
  ): Promise<Record<string, unknown>> {
    this.requests.push(request);
    await onProgress("layout", 0.5);
    return this.answer(request);
  }
  chatAnswer: (request: Record<string, unknown>) => Record<string, unknown> = () => ({});
  async assistant(
    request: Record<string, unknown>,
    onEvent: (event: { type: "delta"; text: string } | { type: "tool"; name: string }) => void,
  ): Promise<Record<string, unknown>> {
    this.requests.push(request);
    onEvent({ type: "tool", name: "search_products" });
    onEvent({ type: "delta", text: "Done: " });
    return this.chatAnswer(request);
  }
}

/** In-memory object storage. */
export class FakeStorage {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
  }
  async get(key: string) {
    const obj = this.objects.get(key);
    if (!obj) throw new NotFoundException("File not found");
    return {
      body: Readable.from(obj.body),
      contentType: obj.contentType,
      contentLength: obj.body.length,
    };
  }
}

/** Signs "Google" ID tokens with a local key pair instead of Google's real keys. */
export class FakeOAuthKeys {
  private constructor(
    private readonly privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"],
    readonly keySet: JWTVerifyGetKey,
  ) {}

  static async create(): Promise<FakeOAuthKeys> {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256" };
    return new FakeOAuthKeys(privateKey, createLocalJWKSet({ keys: [jwk] }));
  }

  googleIdToken(claims: {
    sub: string;
    email: string;
    email_verified?: boolean;
    aud?: string;
  }): Promise<string> {
    return new SignJWT({ email: claims.email, email_verified: claims.email_verified ?? true })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setSubject(claims.sub)
      .setIssuer("https://accounts.google.com")
      .setAudience(claims.aud ?? "test-google-client-id")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(this.privateKey);
  }
}

export interface TestContext {
  app: INestApplication;
  http: ReturnType<typeof request>;
  prisma: PrismaService;
  mail: FakeMail;
  storage: FakeStorage;
  oauthKeys: FakeOAuthKeys;
  jobs: FakeAssetJobs;
  aiQueue: FakeAiJobQueue;
  vision: FakeVisionClient;
  designer: FakeDesignerClient;
  search: SearchService;
}

export async function createTestApp(): Promise<TestContext> {
  const mail = new FakeMail();
  const storage = new FakeStorage();
  const oauthKeys = await FakeOAuthKeys.create();
  const jobs = new FakeAssetJobs();
  const aiQueue = new FakeAiJobQueue();
  const vision = new FakeVisionClient();
  const designer = new FakeDesignerClient();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService)
    .useValue(mail)
    .overrideProvider(StorageService)
    .useValue(storage)
    .overrideProvider(AssetJobs)
    .useValue(jobs)
    .overrideProvider(AiJobQueue)
    .useValue(aiQueue)
    .overrideProvider(VisionClient)
    .useValue(vision)
    .overrideProvider(DesignerClient)
    .useValue(designer)
    .compile();

  // Point the real OAuthService at the local key set.
  const oauth = moduleRef.get(OAuthService);
  (oauth as unknown as { keySet: () => JWTVerifyGetKey }).keySet = () => oauthKeys.keySet;

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return {
    app,
    http: request(app.getHttpServer()),
    prisma: app.get(PrismaService),
    mail,
    storage,
    oauthKeys,
    jobs,
    aiQueue,
    vision,
    designer,
    search: app.get(SearchService),
  };
}

export function uniqueEmail(prefix = "user"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`;
}

/** Returns the raw `hc_rt=...` cookie pair from a response, for sending back. */
export function refreshCookie(res: request.Response): string {
  const header = res.headers["set-cookie"] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith("hc_rt="));
  if (!cookie) throw new Error("No refresh cookie set");
  return cookie.split(";")[0]!;
}

export interface SignedIn {
  token: string;
  cookie: string;
  userId: string;
  email: string;
}

export async function register(
  ctx: TestContext,
  email = uniqueEmail(),
  name = "Test User",
): Promise<SignedIn> {
  const res = await ctx.http
    .post("/v1/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201);
  return {
    token: res.body.accessToken,
    cookie: refreshCookie(res),
    userId: res.body.user.id,
    email,
  };
}

export async function login(
  ctx: TestContext,
  email: string,
  password = PASSWORD,
): Promise<SignedIn> {
  const res = await ctx.http.post("/v1/auth/login").send({ email, password }).expect(200);
  return {
    token: res.body.accessToken,
    cookie: refreshCookie(res),
    userId: res.body.user.id,
    email,
  };
}

export async function refresh(ctx: TestContext, cookie: string): Promise<request.Response> {
  return ctx.http.post("/v1/auth/refresh").set("Cookie", cookie).set("Origin", WEB_ORIGIN);
}

/** Creates a user with the admin role and returns a fresh admin session. */
export async function createAdmin(ctx: TestContext): Promise<SignedIn> {
  const user = await register(ctx, uniqueEmail("admin"), "Admin");
  await ctx.prisma.user.update({
    where: { id: user.userId },
    data: { roles: ["shopper", "admin"] },
  });
  return login(ctx, user.email);
}

export const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

export const APPLICATION = {
  legalName: "Desert Oak Furniture LLC",
  tradeName: "Desert Oak",
  country: "ae",
  tradeLicenceNumber: "CN-1234567",
  tradeLicenceExpiry: "2027-06-30",
  payoutCountry: "AE",
  contactPhone: "+971501234567",
};

export function apply(
  ctx: TestContext,
  token: string,
  file: Buffer = PDF_BYTES,
  filename = "licence.pdf",
) {
  let req = ctx.http.post("/v1/vendor-applications").set("Authorization", `Bearer ${token}`);
  for (const [k, v] of Object.entries(APPLICATION)) req = req.field(k, v);
  return req.attach("tradeLicence", file, filename);
}
