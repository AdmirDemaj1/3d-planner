import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ASSET_QUEUE,
  type AssetJobData,
  type AssetJobResult,
  assetJobResult,
} from "@homecraft/jobs";
import { Queue, QueueEvents } from "bullmq";
import type { Env } from "../config/env.js";

export type AssetResultHandler = (assetId: string, outcome: AssetOutcome) => Promise<void>;

export type AssetOutcome =
  | { kind: "result"; result: AssetJobResult }
  /** The job failed on every attempt (infrastructure problem, not a model problem). */
  | { kind: "failed"; error: string };

/**
 * Producer side of the asset-processing queue. The API owns all data: the worker only returns a
 * result, and this class hands it to the registered handler (CatalogService) to record.
 * Abstract so tests can swap in an in-memory implementation.
 */
export abstract class AssetJobs {
  abstract enqueue(data: AssetJobData): Promise<void>;
  abstract onResult(handler: AssetResultHandler): void;
  /** Current outcome of a job if it has finished, for reconciling after a restart. */
  abstract lookup(assetId: string): Promise<AssetOutcome | null>;
}

@Injectable()
export class BullAssetJobs extends AssetJobs implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BullAssetJobs.name);
  private readonly queue: Queue;
  private readonly events: QueueEvents;
  private handler: AssetResultHandler | null = null;

  constructor(config: ConfigService<Env, true>) {
    super();
    const connection = {
      url: config.get("REDIS_URL", { infer: true }),
      maxRetriesPerRequest: null,
    };
    this.queue = new Queue(ASSET_QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { age: 7 * 86_400 },
        removeOnFail: { age: 30 * 86_400 },
      },
    });
    this.events = new QueueEvents(ASSET_QUEUE, { connection });
  }

  onModuleInit(): void {
    this.events.on("completed", ({ jobId, returnvalue }) => {
      const parsed = assetJobResult.safeParse(
        typeof returnvalue === "string" ? JSON.parse(returnvalue) : returnvalue,
      );
      void this.dispatch(
        jobId,
        parsed.success
          ? { kind: "result", result: parsed.data }
          : { kind: "failed", error: "Worker returned an invalid result" },
      );
    });
    this.events.on("failed", async ({ jobId, failedReason }) => {
      const job = await this.queue.getJob(jobId);
      // Only record a failure once BullMQ has given up retrying.
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        void this.dispatch(jobId, { kind: "failed", error: failedReason });
      }
    });
  }

  private async dispatch(assetId: string, outcome: AssetOutcome): Promise<void> {
    try {
      await this.handler?.(assetId, outcome);
    } catch (error) {
      this.logger.error(`Recording result for asset ${assetId} failed`, (error as Error).stack);
    }
  }

  async enqueue(data: AssetJobData): Promise<void> {
    // jobId = assetId makes enqueueing idempotent and lets us look the job up later.
    await this.queue.add("process", data, { jobId: data.assetId });
  }

  onResult(handler: AssetResultHandler): void {
    this.handler = handler;
  }

  async lookup(assetId: string): Promise<AssetOutcome | null> {
    const job = await this.queue.getJob(assetId);
    if (!job) return null;
    const state = await job.getState();
    if (state === "completed") {
      const parsed = assetJobResult.safeParse(job.returnvalue);
      return parsed.success ? { kind: "result", result: parsed.data } : null;
    }
    if (state === "failed" && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      return { kind: "failed", error: job.failedReason };
    }
    return null;
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.events.close(), this.queue.close()]);
  }
}
