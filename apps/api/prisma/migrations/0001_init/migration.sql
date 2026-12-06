-- pgvector for product embeddings (Sprint 10/11). Installed early so every environment matches.
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable
CREATE TABLE "platform_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("key")
);

-- Default walkway clearance (plan section 4, rule 5).
INSERT INTO "platform_settings" ("key", "value", "updated_at")
VALUES ('fit.minWalkwayClearanceMm', '800', CURRENT_TIMESTAMP);
