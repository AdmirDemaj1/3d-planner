import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    // `prisma generate` does not need a database; migrate/deploy read DATABASE_URL from the env.
    url:
      process.env["DATABASE_URL"] ??
      "postgresql://placeholder:placeholder@localhost:5432/placeholder",
  },
});
