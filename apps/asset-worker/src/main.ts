// Asset worker entry point: consumes the asset-processing queue.
import { ASSET_QUEUE } from "@homecraft/jobs";
import { Worker } from "bullmq";
import { z } from "zod";
import { handleAssetJob } from "./handler.js";
import { createIO } from "./pipeline.js";
import { createS3Store } from "./storage.js";

const env = z
  .object({
    REDIS_URL: z.string().default("redis://localhost:6379"),
    S3_ENDPOINT: z.url().default("http://localhost:9000"),
    S3_REGION: z.string().default("us-east-1"),
    S3_BUCKET: z.string().default("homecraft-assets"),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
    ASSET_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  })
  .parse(process.env);

await createIO(); // load WASM codecs once, before taking jobs
const store = createS3Store(env);

const worker = new Worker(ASSET_QUEUE, (job) => handleAssetJob(job.data, store), {
  connection: { url: env.REDIS_URL, maxRetriesPerRequest: null },
  concurrency: env.ASSET_WORKER_CONCURRENCY,
});

worker.on("completed", (job, result: { status: string }) => {
  console.log(`asset-worker: job ${job.id} ${result.status}`);
});
worker.on("failed", (job, error) => {
  console.error(
    `asset-worker: job ${job?.id} failed (attempt ${job?.attemptsMade}): ${error.message}`,
  );
});
worker.on("error", (error) => console.error(`asset-worker: ${error.message}`));

console.log(
  `asset-worker: listening on "${ASSET_QUEUE}" (concurrency ${env.ASSET_WORKER_CONCURRENCY})`,
);

async function shutdown(signal: string): Promise<void> {
  console.log(`asset-worker: ${signal}, finishing current jobs…`);
  await worker.close();
  store.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
