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
import {
  PhotoRoomError,
  type PhotoTaps,
  planFromPixels,
  reconstructPhotoRoom,
} from "@homecraft/geometry";
import { SCHEMA_VERSION } from "@homecraft/scene-schema";
import type { AiJob, Prisma } from "../generated/prisma/client.js";
import { ErrorCode } from "../common/error-response.js";
import type { Env } from "../config/env.js";
import type { HomeDto } from "../homes/homes.dto.js";
import { HomesService } from "../homes/homes.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { StorageService } from "../storage/storage.service.js";
import { detectDocumentType, detectImageType } from "../storage/file-type.js";
import type { StoredObject } from "../storage/storage.service.js";
import { OwnItemsService } from "../own-items/own-items.service.js";
import { type AiJobRun, AiJobQueue, PermanentFailure } from "./ai-job-queue.js";
import type {
  AcceptDesignDto,
  AcceptPlanDto,
  AcceptRoomDto,
  AcceptedDesignDto,
  AiJobDto,
  CreateDesignJobDto,
} from "./ai-jobs.dto.js";
import { AiDesignService } from "./ai-design.service.js";
import { AiChatService } from "./ai-chat.service.js";
import { DesignerClient } from "./designer-client.js";
import {
  type RecognizedPlan,
  type RoomPhotos,
  acceptRoomSchema,
  recognizedPlanSchema,
  roomPhotosSchema,
} from "./recognition-schema.js";
import { VisionClient, VisionInputError } from "./vision-client.js";

export const MAX_PLAN_BYTES = 20 * 1024 * 1024;
export const MAX_ROOM_PHOTOS = 6;
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/** In-process notifications of job changes; the WebSocket gateway forwards them to owners. */
@Injectable()
export class AiJobEvents extends EventEmitter {
  emitJob(userId: string, job: AiJobDto): void {
    this.emit("job", userId, job);
  }

  /** Streamed text of a chat reply (and tool steps), forwarded to the job's subscribers. */
  emitDelta(
    userId: string,
    jobId: string,
    event: { type: "delta"; text: string } | { type: "tool"; name: string },
  ): void {
    this.emit("delta", userId, jobId, event);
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
    private readonly ownItems: OwnItemsService,
    private readonly designs: AiDesignService,
    private readonly designer: DesignerClient,
    private readonly chat: AiChatService,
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

  async createRoomPhotos(
    userId: string,
    files: Express.Multer.File[] | undefined,
  ): Promise<AiJobDto> {
    const photos = files ?? [];
    if (photos.length < 1 || photos.length > MAX_ROOM_PHOTOS) {
      throw new BadRequestException(`Upload 1 to ${MAX_ROOM_PHOTOS} photos of one room`);
    }
    const types = photos.map((f) => {
      if (f.size === 0 || f.size > MAX_PHOTO_BYTES) {
        throw new BadRequestException("Each photo must be at most 15 MB");
      }
      // Rule 4: the declared content type is untrusted; check the bytes.
      const type = detectImageType(f.buffer);
      if (!type) throw new BadRequestException("Upload JPEG, PNG or WebP photos");
      return type;
    });
    await this.checkRateLimit(userId);
    const job = await this.prisma.aiJob.create({
      data: {
        userId,
        type: "room_reconstruction",
        inputName: `${photos.length} photos`,
        stage: "queued",
      },
    });
    const inputKeys: string[] = [];
    for (const [i, file] of photos.entries()) {
      const key = `ai-jobs/${userId}/${job.id}/source-${i}.${types[i]!.ext}`;
      await this.storage.put(key, file.buffer, types[i]!.mime);
      inputKeys.push(key);
    }
    const saved = await this.prisma.aiJob.update({ where: { id: job.id }, data: { inputKeys } });
    await this.queue.enqueue(job.id);
    return toDto(saved);
  }

  async photo(userId: string, id: string, index: number) {
    const job = await this.own(userId, id);
    const key = job.outputKeys[index];
    if (!key) throw new NotFoundException("No such photo");
    return this.storage.get(key);
  }

  /** Builds the room from the user's corner taps and one measurement, then creates a home with
   * it (rule 5: nothing is saved before the user confirms). */
  async acceptRoom(userId: string, id: string, dto: AcceptRoomDto): Promise<HomeDto> {
    const job = await this.own(userId, id);
    if (job.type !== "room_reconstruction") throw new BadRequestException("Not a room photo job");
    if (job.status !== "succeeded") throw new ConflictException("The photos are not analysed yet");
    if (job.acceptedHomeId) throw new ConflictException("This room was already turned into a home");
    const stored = roomPhotosSchema.safeParse(job.result);
    if (!stored.success) throw new ConflictException("The stored result is invalid");
    const input = acceptRoomSchema.safeParse({
      taps: dto.taps,
      measurement: dto.measurement,
      style: dto.style,
      keepItems: dto.keepItems,
    });
    if (!input.success) {
      throw new BadRequestException({
        code: ErrorCode.VALIDATION_FAILED,
        message: "Invalid corners or measurement",
        details: input.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    const { taps, measurement, style, keepItems } = input.data;
    const photoTaps: PhotoTaps[] = taps.map((t) => {
      const p = stored.data.photos.find((x) => x.index === t.photo);
      if (!p || !p.f || p.cx === null || p.cy === null || !p.rWc) {
        throw new BadRequestException(`Photo ${t.photo + 1} could not be used; retake it`);
      }
      return {
        camera: { f: p.f, cx: p.cx, cy: p.cy, rWc: p.rWc },
        floor: t.floor,
        wall: t.photo % 4,
        ceiling: t.ceiling ?? null,
        confidence: p.confidence,
      };
    });
    let estimate;
    try {
      estimate = reconstructPhotoRoom(photoTaps, measurement);
    } catch (error) {
      if (error instanceof PhotoRoomError) {
        throw new BadRequestException({
          code: ErrorCode.BAD_REQUEST,
          message: error.message,
          details: { reason: error.code },
        });
      }
      throw error;
    }
    const width = estimate.widthMm;
    const depth = estimate.depthMm;
    if (width < 1000 || depth < 1000 || width > 30_000 || depth > 30_000) {
      throw new BadRequestException("The room size looks wrong; check the corners and measurement");
    }
    const ceiling =
      measurement.kind === "ceiling_height"
        ? measurement.mm
        : Math.min(6000, Math.max(2000, estimate.ceilingMm ?? 2700));

    // Furniture to keep: saved to My items and placed in the room (the user moves it into place).
    const items: Record<string, unknown>[] = [];
    let x = 300;
    for (const [i, k] of (keepItems ?? []).entries()) {
      const own = await this.ownItems.create(userId, { ...k, placement: "floor" });
      const w = Math.min(k.widthMm, width - 200);
      if (x + w > width - 100) x = 300;
      items.push({
        id: `i${i + 1}`,
        custom: {
          name: own.name,
          widthMm: k.widthMm,
          depthMm: k.depthMm,
          heightMm: k.heightMm,
          placement: "floor",
          ownItemId: own.id,
        },
        pos: [Math.round(x + w / 2), 0, Math.round(depth / 2)],
        rotY: 0,
      });
      x += w + 200;
    }
    const styleProfile =
      style ??
      (stored.data.style
        ? {
            summary: stored.data.style.summary,
            styles: stored.data.style.styles,
            colours: stored.data.style.colours,
            materials: stored.data.style.materials,
          }
        : undefined);
    const corners: [number, number][] = [
      [0, 0],
      [width, 0],
      [width, depth],
      [0, depth],
    ];
    const scene = {
      schemaVersion: SCHEMA_VERSION,
      units: "mm",
      floors: [
        {
          id: "f1",
          ceilingHeight: ceiling,
          walls: corners.map((a, i) => ({
            id: `w${i + 1}`,
            a,
            b: corners[(i + 1) % 4],
            thickness: 100,
          })),
          openings: [],
          rooms: [
            {
              id: "r1",
              type: dto.roomType,
              name: dto.name,
              polygon: corners,
              ...(styleProfile ? { style: styleProfile } : {}),
            },
          ],
          items,
        },
      ],
    };
    const home = await this.homes.createHomeWithScene(userId, dto.name, "photos", scene);
    const claimed = await this.prisma.aiJob.updateMany({
      where: { id, acceptedHomeId: null },
      data: { acceptedHomeId: home.id },
    });
    if (claimed.count === 0) {
      await this.prisma.home.delete({ where: { id: home.id } });
      throw new ConflictException("This room was already turned into a home");
    }
    return home;
  }

  /** One planner chat message (Sprint 11): the reply streams, the changes come as a diff. */
  async createChat(userId: string, body: unknown): Promise<AiJobDto> {
    const input = await this.chat.prepare(userId, body);
    await this.checkRateLimit(userId, true);
    const job = await this.prisma.aiJob.create({
      data: {
        userId,
        type: "chat",
        inputName: input.message.slice(0, 80),
        stage: "queued",
        input: input as unknown as Prisma.InputJsonValue,
      },
    });
    await this.queue.enqueue(job.id);
    return toDto(job);
  }

  /** Starts the AI designer for one room of a design (Sprint 10). */
  async createDesign(userId: string, dto: CreateDesignJobDto): Promise<AiJobDto> {
    const input = await this.designs.prepare(userId, dto);
    await this.checkRateLimit(userId);
    const job = await this.prisma.aiJob.create({
      data: {
        userId,
        type: "design",
        inputName: `Room ${input.roomId}`,
        stage: "queued",
        input: input as unknown as Prisma.InputJsonValue,
      },
    });
    await this.queue.enqueue(job.id);
    return toDto(job);
  }

  async acceptDesign(userId: string, id: string, dto: AcceptDesignDto): Promise<AcceptedDesignDto> {
    return this.designs.accept(userId, await this.own(userId, id), dto);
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
  private async checkRateLimit(userId: string, chat = false): Promise<void> {
    const limit = chat
      ? this.config.get("AI_CHAT_PER_HOUR", { infer: true })
      : this.config.get("AI_JOBS_PER_HOUR", { infer: true });
    const recent = await this.prisma.aiJob.count({
      where: {
        userId,
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
        type: chat ? "chat" : { not: "chat" },
      },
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
    const supported =
      (job.type === "plan_recognition" && job.inputKey) ||
      (job.type === "room_reconstruction" && job.inputKeys.length > 0) ||
      (job.type === "design" && job.input) ||
      (job.type === "chat" && job.input);
    if (!supported) {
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
    let lastWrite = 0;
    const onProgress = async (stage: string, progress: number) => {
      // Throttle writes: progress events can be frequent.
      if (Date.now() - lastWrite < 250 && progress < 0.9) return;
      lastWrite = Date.now();
      await this.update(jobId, { stage, progress: Math.min(Math.max(progress, 0), 0.95) });
    };
    try {
      if (job.type === "plan_recognition") {
        const data = await this.read(job.inputKey!);
        const raw = await this.vision.recognizePlan(
          data,
          onProgress,
          AbortSignal.timeout(timeoutMs),
        );
        await this.complete(job, raw);
      } else if (job.type === "chat") {
        const request = await this.chat.buildRequest(job);
        const raw = await this.designer.assistant(
          request,
          (event) => this.events.emitDelta(job.userId, job.id, event),
          AbortSignal.timeout(timeoutMs),
        );
        const stored = await this.chat.complete(job, raw);
        if (!stored) return this.fail(job, "The assistant's answer was invalid.");
        const llm = stored["llm"] as {
          model: string;
          inputTokens: number;
          outputTokens: number;
          costUsd: number;
        } | null;
        await this.update(jobId, {
          status: "succeeded",
          progress: 1,
          stage: "done",
          result: stored as unknown as Prisma.InputJsonValue,
          llmModel: llm?.model ?? null,
          llmInputTokens: llm?.inputTokens ?? null,
          llmOutputTokens: llm?.outputTokens ?? null,
          costUsd: llm?.costUsd ?? null,
          finishedAt: new Date(),
        });
      } else if (job.type === "design") {
        const request = await this.designs.buildRequest(job);
        const raw = await this.designer.design(request, onProgress, AbortSignal.timeout(timeoutMs));
        const stored = await this.designs.complete(job, raw);
        if (!stored) return this.fail(job, "The design result was invalid.");
        const llm = stored["llm"] as {
          model: string;
          inputTokens: number;
          outputTokens: number;
          costUsd: number;
        } | null;
        await this.update(jobId, {
          status: "succeeded",
          progress: 1,
          stage: "done",
          result: stored as unknown as Prisma.InputJsonValue,
          llmModel: llm?.model ?? null,
          llmInputTokens: llm?.inputTokens ?? null,
          llmOutputTokens: llm?.outputTokens ?? null,
          costUsd: llm?.costUsd ?? null,
          finishedAt: new Date(),
        });
      } else {
        const photos = await Promise.all(
          job.inputKeys.map(async (key) => {
            const stored = await this.storage.get(key);
            return { data: await this.read(key, stored), mime: stored.contentType };
          }),
        );
        const raw = await this.vision.analyzeRoomPhotos(
          photos,
          onProgress,
          AbortSignal.timeout(timeoutMs),
        );
        await this.completeRoom(job, raw);
      }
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

  private async read(key: string, stored?: StoredObject): Promise<Buffer> {
    const obj = stored ?? (await this.storage.get(key));
    const chunks: Buffer[] = [];
    for await (const chunk of obj.body) chunks.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks);
  }

  private async fail(job: AiJob, message: string): Promise<never> {
    await this.update(job.id, {
      status: "failed",
      errorCode: "INVALID_RESULT",
      errorMessage: message,
      finishedAt: new Date(),
    });
    throw new PermanentFailure("invalid result");
  }

  private async completeRoom(job: AiJob, raw: Record<string, unknown>): Promise<void> {
    const rawPhotos = Array.isArray(raw["photos"])
      ? (raw["photos"] as Record<string, unknown>[])
      : [];
    const images = rawPhotos.map((p) => p["imageJpegBase64"]);
    const photos = rawPhotos.map(({ imageJpegBase64: _image, ...rest }) => rest);
    const parsed = roomPhotosSchema.safeParse({ ...raw, photos });
    if (!parsed.success || images.some((i) => typeof i !== "string")) {
      return this.fail(job, "The photo analysis result was invalid.");
    }
    const outputKeys: string[] = [];
    for (const [i, image] of images.entries()) {
      const key = `ai-jobs/${job.userId}/${job.id}/photo-${i}.jpg`;
      await this.storage.put(key, Buffer.from(image as string, "base64"), "image/jpeg");
      outputKeys.push(key);
    }
    const result: RoomPhotos = parsed.data;
    await this.update(job.id, {
      status: "succeeded",
      progress: 1,
      stage: "done",
      outputKeys,
      result: result as unknown as Prisma.InputJsonValue,
      llmModel: result.llm?.model ?? null,
      llmInputTokens: result.llm?.inputTokens ?? null,
      llmOutputTokens: result.llm?.outputTokens ?? null,
      costUsd: result.llm?.costUsd ?? null,
      finishedAt: new Date(),
    });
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
