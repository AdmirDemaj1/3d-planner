import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AiClientService } from "../ai/ai-client.service.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { DependencyCheckDto, LivenessDto, ReadinessDto } from "./health.dto.js";

async function timed(check: () => Promise<unknown>): Promise<DependencyCheckDto> {
  const started = performance.now();
  try {
    await check();
    return { status: "up", latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { status: "down", latencyMs: Math.round(performance.now() - started) };
  }
}

@Injectable()
export class HealthService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly ai: AiClientService,
  ) {}

  liveness(): LivenessDto {
    return {
      status: "ok",
      service: "api",
      version: this.config.get("APP_VERSION", { infer: true }),
      uptimeSeconds: Math.round(process.uptime() * 10) / 10,
    };
  }

  async readiness(): Promise<ReadinessDto> {
    const [database, ai] = await Promise.all([
      timed(() => this.prisma.ping()),
      timed(() => this.ai.ping()),
    ]);
    const allUp = database.status === "up" && ai.status === "up";
    return { status: allUp ? "ok" : "degraded", checks: { database, ai } };
  }
}
