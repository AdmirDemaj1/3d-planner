import { describe, expect, it } from "vitest";
import { validateEnv } from "./env.js";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  AI_SERVICE_URL: "http://localhost:8000",
  AI_SERVICE_TOKEN: "x".repeat(32),
};

describe("validateEnv", () => {
  it("applies defaults", () => {
    const env = validateEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe("development");
  });

  it("refuses a short service token", () => {
    expect(() => validateEnv({ ...base, AI_SERVICE_TOKEN: "short" })).toThrow(/AI_SERVICE_TOKEN/);
  });

  it("refuses a missing database url", () => {
    const { DATABASE_URL: _omit, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });
});
