import type { IncomingMessage } from "node:http";
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HttpAdapterHost } from "@nestjs/core";
import { type WebSocket, WebSocketServer } from "ws";
import { TokenService } from "../auth/token.service.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { AiJobDto } from "./ai-jobs.dto.js";
import { AiJobEvents, toDto } from "./ai-jobs.service.js";

export const WS_PATH = "/v1/ws";
const MAX_SUBSCRIPTIONS = 20;

interface Client {
  userId: string | null;
  jobs: Set<string>;
}

type ClientMessage =
  | { type: "auth"; token: string }
  | { type: "subscribe"; jobId: string }
  | { type: "unsubscribe"; jobId: string };

/**
 * WebSocket for AI job progress. Protocol (JSON messages):
 *   → {type:"auth", token}               access token, as for the REST API
 *   → {type:"subscribe", jobId}          only the job's owner may subscribe
 *   ← {type:"job", job: AiJobDto}        on subscribe and on every change
 *   ← {type:"error", code, message}
 * Progress events are delivered by this API instance's worker; clients also poll
 * GET /v1/ai-jobs/{id} as a fallback (ADR 0013).
 */
@Injectable()
export class AiJobsGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AiJobsGateway.name);
  private server: WebSocketServer | null = null;
  private readonly clients = new Map<WebSocket, Client>();
  private readonly origins: string[];

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly events: AiJobEvents,
    config: ConfigService<Env, true>,
  ) {
    this.origins = config
      .get("WEB_ORIGIN", { infer: true })
      .split(",")
      .map((o) => o.trim());
  }

  onApplicationBootstrap(): void {
    const httpServer = this.adapterHost.httpAdapter?.getHttpServer();
    if (!httpServer) return;
    this.server = new WebSocketServer({
      server: httpServer,
      path: WS_PATH,
      maxPayload: 4096,
      // Browsers send Origin: reject other sites (cross-site WebSocket hijacking).
      verifyClient: ({ origin }: { origin?: string }) => !origin || this.origins.includes(origin),
    });
    this.server.on("connection", (socket: WebSocket, _req: IncomingMessage) =>
      this.connect(socket),
    );
    this.events.on("job", (userId: string, job: AiJobDto) => this.push(userId, job));
    this.events.on("delta", (userId: string, jobId: string, event: Record<string, unknown>) => {
      for (const [socket, client] of this.clients) {
        if (client.userId === userId && client.jobs.has(jobId))
          this.send(socket, { ...event, jobId });
      }
    });
  }

  private connect(socket: WebSocket): void {
    const client: Client = { userId: null, jobs: new Set() };
    this.clients.set(socket, client);
    let alive = true;
    socket.on("pong", () => (alive = true));
    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 30_000);
    // Unauthenticated sockets are closed after 10 s.
    const authTimer = setTimeout(
      () => !client.userId && socket.close(4401, "auth required"),
      10_000,
    );
    socket.on("close", () => {
      clearInterval(heartbeat);
      clearTimeout(authTimer);
      this.clients.delete(socket);
    });
    socket.on("message", (data) => {
      void this.handle(socket, client, data.toString()).catch((error: unknown) => {
        this.logger.warn(`ws message failed: ${error instanceof Error ? error.message : error}`);
      });
    });
  }

  private send(socket: WebSocket, message: unknown): void {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  }

  private async handle(socket: WebSocket, client: Client, raw: string): Promise<void> {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      return this.send(socket, { type: "error", code: "BAD_MESSAGE", message: "Invalid JSON" });
    }
    if (msg.type === "auth" && typeof msg.token === "string") {
      try {
        client.userId = (await this.tokens.verifyAccessToken(msg.token)).id;
        this.send(socket, { type: "ready" });
      } catch {
        this.send(socket, { type: "error", code: "UNAUTHORIZED", message: "Invalid token" });
        socket.close(4401, "unauthorized");
      }
      return;
    }
    if (!client.userId) {
      return this.send(socket, { type: "error", code: "UNAUTHORIZED", message: "Send auth first" });
    }
    if (msg.type === "subscribe" && typeof msg.jobId === "string") {
      if (client.jobs.size >= MAX_SUBSCRIPTIONS) {
        return this.send(socket, { type: "error", code: "TOO_MANY", message: "Too many jobs" });
      }
      const job = /^[0-9a-f-]{36}$/i.test(msg.jobId)
        ? await this.prisma.aiJob.findFirst({ where: { id: msg.jobId, userId: client.userId } })
        : null;
      if (!job)
        return this.send(socket, { type: "error", code: "NOT_FOUND", message: "Job not found" });
      client.jobs.add(job.id);
      this.send(socket, { type: "job", job: toDto(job) });
      return;
    }
    if (msg.type === "unsubscribe" && typeof msg.jobId === "string") {
      client.jobs.delete(msg.jobId);
    }
  }

  private push(userId: string, job: AiJobDto): void {
    for (const [socket, client] of this.clients) {
      if (client.userId === userId && client.jobs.has(job.id))
        this.send(socket, { type: "job", job });
    }
  }

  async onModuleDestroy(): Promise<void> {
    for (const socket of this.clients.keys()) socket.terminate();
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }
}
