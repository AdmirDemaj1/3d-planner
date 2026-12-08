import { inject } from "vitest";

// Runs before each integration test file is imported, so ConfigModule sees the container URL.
process.env["DATABASE_URL"] = inject("databaseUrl");
process.env["MEILI_URL"] = inject("meiliUrl");
