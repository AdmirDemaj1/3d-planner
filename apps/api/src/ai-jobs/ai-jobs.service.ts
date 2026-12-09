import { EventEmitter } from "node:events";
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { planFromPixels } from "@homecraft/geometry";
import { SCHEMA_VERSION } from "@homecraft/scene-schema";
import type { AiJob, Prisma } from "../generated/prisma/client.js";
import { ErrorCode } from "../common/error-response.js";
import type { Env } from "../config/env.js";
import type { HomeDto } from "../homes/homes.dto.js";
import { HomesService } from "../homes/homes.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { StorageService } from "../storage/storage.service.js";
import { detectDocumentType } from "../storage/file-type.js";
import { type AiJobRun, AiJobQueue, PermanentFailure } from "./ai-job-queue.js";
import type { AcceptPlanDto, AiJobDto } from "./ai-jobs.dto.js";
import { type RecognizedPlan, recognizedPlanSchema } from "./recognition-schema.js";
import { VisionClient, VisionInputError } from "./vision-client.js";

export const MAX_PLAN_BYTES = 20 * 1024 * 1024;

/** In-process notifications of job changes; the WebSocket gateway forwards them to owners. */
@Injectable()
export class AiJobEvents extends EventEmitter {
  emitJob(userId: string, job: AiJobDto): void {
    this.emit("job", userId, job);
  }
}

export function toDto(job: AiJob): AiJobDto {
  const result = job.status === "succeeded" ? (job.result as Record<string, unknown> | null) : null;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    inputName: job.inputName,
    error: job.errorCode ? { code: job.errorCode, message: job.errorMessage ?? "" } : null,
    result,
    acceptedHomeId: job.acceptedHomeId,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

function safeFileName(name: string | undefined): string | null {
  if (!name) return null;
  const base = name.split(/[\\/]/).pop() ?? "";
  // Rule 6: names are shown back to the owner only; strip control characters and cap length.
  const clean = [...base]
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f;
    })
    .join("")
    .slice(0, 120);
  return clean || null;
}

@Injectable()
export class AiJobsService implements OnModuleInit {
  private readonly logger = new Logger(AiJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: AiJobQueue,
    private readonly vision: VisionClient,
    private readonly homes: HomesService,
    private readonly events: AiJobEvents,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit(): void {
    this.queue.process((run) => this.run(run));
  }

  // ---------------------------------------------------------------------------
  // Shopper API
  // ---------------------------------------------------------------------------

  async createPlanRecognition(
    userId: string,
    file: Express.Multer.File | undefined,
  ): Promise<AiJobDto> {
    if (!file || file.size === 0) throw new BadRequestException("Attach a floor plan file");
    if (file.size > MAX_PLAN_BYTES) throw new BadRequestException("The file is larger than 20 MB");
    // Rule 4: the declared content type is untrusted; check the bytes.
    const type = detectDocumentType(file.buffer);
    if (!type) throw new BadRequestException("Upload a PNG, JPEG or PDF floor plan");
    await this.checkRateLimit(userId);

    const job = await this.prisma.aiJob.create({
      data: {
        userId,
        type: "plan_recognition",
        inputName: safeFileName(file.originalname),
        inputMime: type.mime,
        stage: "queued",
      },
    });
    const inputKey = `ai-jobs/${userId}/${job.id}/source.${type.ext}`;
    await this.storage.put(inputKey, file.buffer, type.mime);
    const saved = await this.prisma.aiJob.update({ where: { id: job.id }, data: { inputKey } });
    await this.queue.enqueue(job.id);
    return toDto(saved);
  }

  async get(userId: string, id: string): Promise<AiJobDto> {
    return toDto(await this.own(userId, id));
  }

  async image(userId: string, id: string) {
    const job = await this.own(userId, id);
    if (!job.outputKey) throw new NotFoundException("No image for this job");
    return this.storage.get(job.outputKey);
  }

  /** Turns a calibrated recognition into a home (rule 5: the user confirms; nothing is saved
   * before). Every recognised plan must be calibrated: the scale is required here. */
  async acceptPlan(userId: string, id: string, dto: AcceptPlanDto): Promise<HomeDto> {
    const job = await this.own(userId, id);
    if (job.type !== "plan_recognition")
      throw new BadRequestException("Not a plan recognition job");
    if (job.status !== "succeeded") throw new ConflictException("The plan is not recognised yet");
    if (job.acceptedHomeId) throw new ConflictException("This plan was already turned into a home");
    const parsed = recognizedPlanSchema.safeParse(job.result);
    if (!parsed.success) throw new ConflictException("The stored result is invalid");
    if (dto.calibrationSource === "user_line" && !dto.referenceMm) {
      throw new BadRequestException("Give the known length of the calibration line");
    }

    const ceilingHeight = dto.ceilingHeight ?? 2700;
    const geometry = planFromPixels(parsed.data, {
      mmPerPx: dto.mmPerPx,
      ceilingHeight,
      excludeWallIds: dto.excludeWallIds ?? [],
    });
    if (geometry.walls.length === 0) throw new BadRequestException("No walls left to import");
    const scene = {
      schemaVersion: SCHEMA_VERSION,
      units: "mm",
      floors: [
        {
          id: "f1",
          ceilingHeight,
          calibration: {
            mmPerPx: Math.round(dto.mmPerPx * 10_000) / 10_000,
            source: dto.calibrationSource,
            ...(dto.referenceMm ? { referenceMm: dto.referenceMm } : {}),
          },
          walls: geometry.walls,
          openings: geometry.openings,
          rooms: geometry.rooms,
          items: [],
        },
      ],
    };
    const home = await this.homes.createHomeWithScene(userId, dto.name, "upload", scene);
    // Only one acceptance wins, even under concurrent requests.
    const claimed = await this.prisma.aiJob.updateMany({
      where: { id, acceptedHomeId: null },
      data: { acceptedHomeId: home.id },
    });
    if (claimed.count === 0) {
      await this.prisma.home.delete({ where: { id: home.id } });
      throw new ConflictException("This plan was already turned into a home");
    }
    return home;
  }

  private async own(userId: string, id: string): Promise<AiJob> {
    const job = await this.prisma.aiJob.findFirst({ where: { id, userId } });
    if (!job) throw new NotFoundException("Job not found");
    return job;
  }

  /** Per-user limit on AI jobs started per hour (cost control). */
  private async checkRateLimit(userId: string): Promise<void> {
    const limit = this.config.get("AI_JOBS_PER_HOUR", { infer: true });
    const recent = await this.prisma.aiJob.count({
      where: { userId, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
    });
    if (recent >= limit) {
      throw new HttpException(
        { code: ErrorCode.RATE_LIMITED, message: "Too many AI jobs this hour. Try again later." },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Worker
  // ---------------------------------------------------------------------------

  private async update(id: string, data: Prisma.AiJobUpdateInput): Promise<AiJob> {
    const job = await this.prisma.aiJob.update({ where: { id }, data });
    this.events.emitJob(job.userId, toDto(job));
    return job;
  }

  /** One attempt of a job. Throws to let the queue retry; PermanentFailure stops retries. */
  async run({ jobId, attempt, final }: AiJobRun): Promise<void> {
    const job = await this.prisma.aiJob.findUnique({ where: { id: jobId } });
    if (!job || job.status === "succeeded" || job.status === "failed") return;
    if (job.type !== "plan_recognition" || !job.inputKey) {
      await this.update(jobId, {
        status: "failed",
        errorCode: "UNSUPPORTED_JOB",
        errorMessage: "This job type is not supported yet.",
        finishedAt: new Date(),
      });
      throw new PermanentFailure("unsupported job");
    }
    await this.update(jobId, {
      status: "running",
      attempts: attempt,
      stage: "starting",
      startedAt: job.startedAt ?? new Date(),
    });

    const timeoutMs = this.config.get("AI_JOB_TIMEOUT_SECONDS", { infer: true }) * 1000;
    try {
      const stored = await this.storage.get(job.inputKey);
      const chunks: Buffer[] = [];
      for await (const chunk of stored.body) chunks.push(Buffer.from(chunk as Uint8Array));
      let lastWrite = 0;
      const raw = await this.vision.recognizePlan(
        Buffer.concat(chunks),
        async (stage, progress) => {
          // Throttle writes: progress events can be frequent.
          if (Date.now() - lastWrite < 250 && progress < 0.9) return;
          lastWrite = Date.now();
          await this.update(jobId, { stage, progress: Math.min(Math.max(progress, 0), 0.95) });
        },
        AbortSignal.timeout(timeoutMs),
      );
      await this.complete(job, raw);
    } catch (error) {
      if (error instanceof VisionInputError) {
        await this.update(jobId, {
          status: "failed",
          errorCode: error.code,
          errorMessage: error.message,
          finishedAt: new Date(),
        });
        throw new PermanentFailure(error.code);
      }
      if (error instanceof PermanentFailure) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`AI job ${jobId} attempt ${attempt} failed: ${message}`);
      if (final) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        await this.update(jobId, {
          status: "failed",
          errorCode: timedOut ? "TIMEOUT" : "SERVICE_UNAVAILABLE",
          errorMessage: timedOut
            ? "Recognition took too long. Try a smaller or clearer file."
            : "The recognition service is unavailable. Try again later.",
          finishedAt: new Date(),
        });
      } else {
        await this.update(jobId, { stage: "retrying" });
      }
      throw error;
    }
  }

  private async complete(job: AiJob, raw: Record<string, unknown>): Promise<void> {
    const { imagePngBase64, ...rest } = raw;
    const parsed = recognizedPlanSchema.safeParse(rest);
    if (!parsed.success || typeof imagePngBase64 !== "string") {
      await this.update(job.id, {
        status: "failed",
        errorCode: "INVALID_RESULT",
        errorMessage: "The recognition result was invalid.",
        finishedAt: new Date(),
      });
      throw new PermanentFailure("invalid result");
    }
    const result: RecognizedPlan = parsed.data;
    const outputKey = `ai-jobs/${job.userId}/${job.id}/plan.png`;
    await this.storage.put(outputKey, Buffer.from(imagePngBase64, "base64"), "image/png");
    await this.update(job.id, {
      status: "succeeded",
      progress: 1,
      stage: "done",
      outputKey,
      result: result as unknown as Prisma.InputJsonValue,
      llmModel: result.llm?.model ?? null,
      llmInputTokens: result.llm?.inputTokens ?? null,
      llmOutputTokens: result.llm?.outputTokens ?? null,
      costUsd: result.llm?.costUsd ?? null,
      finishedAt: new Date(),
    });
  }
}
