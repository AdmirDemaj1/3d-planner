import { z } from "zod";

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === "" ? undefined : v));

/** Every environment variable the API reads. Validated once at boot; the app refuses to start otherwise. */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_VERSION: z.string().default("0.0.0-dev"),
  /** Comma-separated list of allowed browser origins. The first is used for links in emails. */
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, "must be a postgres:// or postgresql:// URL"),
  AI_SERVICE_URL: z.url(),
  /** Shared secret for NestJS → Python calls. Never sent to the browser. */
  AI_SERVICE_TOKEN: z.string().min(32, "AI_SERVICE_TOKEN must be at least 32 characters"),
  /** Python vision service (floor plan recognition). Same service token as the AI service. */
  VISION_SERVICE_URL: z.url().default("http://localhost:8001"),
  /** Seed the house vendor's demo catalog on startup (local development and demos). */
  SEED_DEMO_CATALOG: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v ?? (process.env["NODE_ENV"] === "test" ? "false" : "true")) === "true"),
  /** Planner chat messages each user may send per hour. */
  AI_CHAT_PER_HOUR: z.coerce.number().int().positive().default(60),
  /** AI jobs each user may start per hour (all types except chat). */
  AI_JOBS_PER_HOUR: z.coerce.number().int().positive().default(20),
  /** Hard limit for one attempt of an AI job, in seconds. */
  AI_JOB_TIMEOUT_SECONDS: z.coerce.number().int().min(10).max(1800).default(180),
  /** AI jobs processed at the same time by one API instance. */
  AI_JOB_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  SENTRY_DSN: optionalString,
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),

  // --- Auth ---
  /** HMAC secret for access tokens (HS256). Generate with `openssl rand -hex 32`. */
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  VENDOR_INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  /** Requests per minute per IP on sign-in / sign-up / reset endpoints. */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  /** OAuth: sign-in with a provider is enabled only when its client id is set. */
  GOOGLE_CLIENT_ID: optionalString,
  APPLE_CLIENT_ID: optionalString,

  // --- Queues ---
  REDIS_URL: z.string().default("redis://localhost:6379"),

  // --- Search (Meilisearch). Only the API talks to it; the browser never does. ---
  MEILI_URL: z.url().default("http://localhost:7700"),
  MEILI_MASTER_KEY: z.string().min(16, "MEILI_MASTER_KEY must be at least 16 characters"),
  /** Prefix for index names, so environments/tests can share one Meilisearch. */
  MEILI_INDEX_PREFIX: z.string().default(""),

  // --- Email ---
  /** SMTP connection URL. Locally this is Mailpit (smtp://localhost:1025). */
  SMTP_URL: z.string().default("smtp://localhost:1025"),
  MAIL_FROM: z.string().default("HomeCraft <no-reply@homecraft.local>"),

  // --- Object storage (S3-compatible) ---
  S3_ENDPOINT: z.url().default("http://localhost:9000"),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("homecraft-assets"),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join("\n")}`);
  }
  return result.data;
}

/** The first allowed web origin — used to build links in emails. */
export function primaryWebOrigin(env: Pick<Env, "WEB_ORIGIN">): string {
  return env.WEB_ORIGIN.split(",")[0]!.trim().replace(/\/$/, "");
}
