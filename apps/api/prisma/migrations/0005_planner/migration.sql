-- CreateEnum
CREATE TYPE "home_source" AS ENUM ('blank', 'sample', 'upload', 'photos');

-- CreateEnum
CREATE TYPE "sample_type" AS ENUM ('studio', 'one_bedroom', 'two_bedroom', 'three_bedroom', 'villa', 'office', 'room');

-- CreateEnum
CREATE TYPE "design_status" AS ENUM ('draft', 'ai_proposal', 'final');

-- CreateTable
CREATE TABLE "sample_plans" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "type" "sample_type" NOT NULL,
    "area_mm2" INTEGER NOT NULL,
    "scene" JSONB NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sample_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homes" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "source" "home_source" NOT NULL,
    "sample_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "homes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "designs" (
    "id" TEXT NOT NULL,
    "home_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "design_status" NOT NULL DEFAULT 'draft',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "schema_version" INTEGER NOT NULL,
    "scene" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "designs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sample_plans_slug_key" ON "sample_plans"("slug");

-- CreateIndex
CREATE INDEX "sample_plans_published_sort_order_idx" ON "sample_plans"("published", "sort_order");

-- CreateIndex
CREATE INDEX "homes_owner_id_updated_at_idx" ON "homes"("owner_id", "updated_at");

-- CreateIndex
CREATE INDEX "designs_home_id_updated_at_idx" ON "designs"("home_id", "updated_at");

-- AddForeignKey
ALTER TABLE "homes" ADD CONSTRAINT "homes_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homes" ADD CONSTRAINT "homes_sample_id_fkey" FOREIGN KEY ("sample_id") REFERENCES "sample_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "designs" ADD CONSTRAINT "designs_home_id_fkey" FOREIGN KEY ("home_id") REFERENCES "homes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "designs" ADD CONSTRAINT "designs_revision_positive" CHECK ("revision" >= 1);
ALTER TABLE "sample_plans" ADD CONSTRAINT "sample_plans_area_non_negative" CHECK ("area_mm2" >= 0);
