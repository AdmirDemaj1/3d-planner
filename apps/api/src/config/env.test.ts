import { describe, expect, it } from "vitest";
import { validateEnv } from "./env.js";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  AI_SERVICE_URL: "http://localhost:8000",
  AI_SERVICE_TOKEN: "x".repeat(32),
  JWT_ACCESS_SECRET: "y".repeat(32),
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  MEILI_MASTER_KEY: "m".repeat(16),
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

  it("accepts both postgres:// and postgresql:// URLs", () => {
    expect(validateEnv({ ...base, DATABASE_URL: "postgres://u:p@h:5432/d" }).DATABASE_URL).toMatch(
      /^postgres:/,
    );
    expect(() => validateEnv({ ...base, DATABASE_URL: "mysql://u:p@h/d" })).toThrow(/DATABASE_URL/);
  });

  it("refuses a short JWT secret", () => {
    expect(() => validateEnv({ ...base, JWT_ACCESS_SECRET: "short" })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("refuses a missing database url", () => {
    const { DATABASE_URL: _omit, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });
});
