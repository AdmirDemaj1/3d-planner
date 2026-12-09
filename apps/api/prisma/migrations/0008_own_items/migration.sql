-- Shoppers' own items: private, true-size placeholders for furniture they already have.
CREATE TABLE "own_items" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "width_mm" INTEGER NOT NULL,
    "depth_mm" INTEGER NOT NULL,
    "height_mm" INTEGER NOT NULL,
    "placement" "placement_rule" NOT NULL DEFAULT 'floor',
    "colour" TEXT,
    "photo_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "own_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "own_items_size_positive" CHECK ("width_mm" > 0 AND "depth_mm" > 0 AND "height_mm" > 0)
);

CREATE INDEX "own_items_owner_id_created_at_idx" ON "own_items"("owner_id", "created_at");

ALTER TABLE "own_items" ADD CONSTRAINT "own_items_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
