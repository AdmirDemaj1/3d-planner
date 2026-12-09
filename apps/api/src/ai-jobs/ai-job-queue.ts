import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { type Job, Queue, UnrecoverableError, Worker } from "bullmq";
import type { Env } from "../config/env.js";

export const AI_JOB_QUEUE = "ai-jobs";
export const AI_JOB_ATTEMPTS = 3;

export interface AiJobRun {
  jobId: string;
  /** 1-based attempt number. */
  attempt: number;
  final: boolean;
}

/** Returning normally completes the job; throwing `PermanentFailure` stops retries. */
export type AiJobProcessor = (run: AiJobRun) => Promise<void>;

export class PermanentFailure extends UnrecoverableError {}

/**
 * Queue for AI jobs. The API both enqueues and processes them (one worker per API instance);
 * the job record in Postgres is the source of truth, the queue only schedules attempts.
 * Abstract so tests can run jobs inline.
 */
export abstract class AiJobQueue {
  abstract enqueue(jobId: string): Promise<void>;
  abstract process(processor: AiJobProcessor): void;
}

@Injectable()
export class BullAiJobQueue extends AiJobQueue implements OnModuleDestroy {
  private readonly logger = new Logger(BullAiJobQueue.name);
  private readonly queue: Queue;
  private worker: Worker | null = null;
  private readonly connection: { url: string; maxRetriesPerRequest: null };

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
    this.connection = { url: config.get("REDIS_URL", { infer: true }), maxRetriesPerRequest: null };
    this.queue = new Queue(AI_JOB_QUEUE, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: AI_JOB_ATTEMPTS,
        backoff: { type: "exponential", delay: 5_000 },
        removeOnComplete: { age: 7 * 86_400 },
        removeOnFail: { age: 30 * 86_400 },
      },
    });
  }

  async enqueue(jobId: string): Promise<void> {
    await this.queue.add("run", { jobId }, { jobId });
  }

  process(processor: AiJobProcessor): void {
    if (this.worker) return;
    this.worker = new Worker(
      AI_JOB_QUEUE,
      async (job: Job<{ jobId: string }>) => {
        const attempt = job.attemptsMade + 1;
        await processor({
          jobId: job.data.jobId,
          attempt,
          final: attempt >= (job.opts.attempts ?? AI_JOB_ATTEMPTS),
        });
      },
      {
        connection: this.connection,
        concurrency: this.config.get("AI_JOB_CONCURRENCY", { infer: true }),
      },
    );
    this.worker.on("error", (error) => this.logger.error(`AI job worker: ${error.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
  }
}
