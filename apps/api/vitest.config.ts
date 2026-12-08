import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

const sharedEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://homecraft:homecraft@localhost:5432/homecraft_test",
  AI_SERVICE_URL: "http://ai.invalid:8000",
  AI_SERVICE_TOKEN: "test-service-token-that-is-long-enough-123456",
  JWT_ACCESS_SECRET: "test-jwt-secret-that-is-long-enough-0123456789",
  S3_ACCESS_KEY: "test",
  S3_SECRET_KEY: "test",
  SMTP_URL: "smtp://mail.invalid:1025",
  WEB_ORIGIN: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "test-google-client-id",
  AUTH_RATE_LIMIT_PER_MINUTE: "10000",
  MEILI_URL: "http://meili.invalid:7700",
  MEILI_MASTER_KEY: "test-meili-master-key-0000",
};

// SWC (not esbuild) so decorator metadata is emitted — Nest's DI depends on it.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    env: sharedEnv,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts", "test/**/*.e2e.test.ts"],
        },
      },
      {
        // Real PostgreSQL via Testcontainers (needs Docker). Mail, storage and OAuth keys are faked.
        extends: true,
        test: {
          name: "int",
          include: ["test/**/*.int.test.ts"],
          globalSetup: ["test/support/postgres.global-setup.ts"],
          setupFiles: ["test/support/int.setup.ts"],
          // One database for all files: run files sequentially to keep data predictable.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
});
