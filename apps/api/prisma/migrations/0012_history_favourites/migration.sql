-- Sprint 13: design history, favourites, homes copied from shared links.
ALTER TYPE "home_source" ADD VALUE 'shared';

CREATE TABLE "design_versions" (
    "id" TEXT NOT NULL,
    "design_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "scene" JSONB NOT NULL,
    "item_count" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "design_versions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "design_versions_design_id_created_at_idx" ON "design_versions"("design_id", "created_at");
ALTER TABLE "design_versions" ADD CONSTRAINT "design_versions_design_id_fkey"
    FOREIGN KEY ("design_id") REFERENCES "designs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "favourites" (
    "user_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favourites_pkey" PRIMARY KEY ("user_id", "product_id")
);
CREATE INDEX "favourites_user_id_created_at_idx" ON "favourites"("user_id", "created_at");
ALTER TABLE "favourites" ADD CONSTRAINT "favourites_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "favourites" ADD CONSTRAINT "favourites_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
