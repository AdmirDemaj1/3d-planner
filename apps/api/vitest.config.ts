import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// SWC (not esbuild) so decorator metadata is emitted — Nest's DI depends on it.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://homecraft:homecraft@localhost:5432/homecraft_test",
      AI_SERVICE_URL: "http://ai.invalid:8000",
      AI_SERVICE_TOKEN: "test-service-token-that-is-long-enough-123456",
    },
  },
});
