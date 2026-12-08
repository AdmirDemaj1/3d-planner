-- CreateEnum
CREATE TYPE "placement_rule" AS ENUM ('floor', 'wall', 'ceiling', 'on_surface', 'outdoor');

-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('draft', 'in_review', 'published', 'archived');

-- CreateEnum
CREATE TYPE "asset3d_status" AS ENUM ('processing', 'ready', 'rejected', 'failed');

-- CreateTable
CREATE TABLE "categories" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "parent_id" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "placement" "placement_rule" NOT NULL DEFAULT 'floor',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "title_ar" TEXT NOT NULL,
    "description_en" TEXT NOT NULL DEFAULT '',
    "description_ar" TEXT NOT NULL DEFAULT '',
    "brand" TEXT,
    "placement" "placement_rule",
    "style_tags" TEXT[],
    "colours" TEXT[],
    "materials" TEXT[],
    "status" "product_status" NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_variants" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name_en" TEXT NOT NULL DEFAULT '',
    "name_ar" TEXT NOT NULL DEFAULT '',
    "price_minor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'AED',
    "stock" INTEGER NOT NULL DEFAULT 0,
    "width_mm" INTEGER NOT NULL,
    "depth_mm" INTEGER NOT NULL,
    "height_mm" INTEGER NOT NULL,
    "seat_height_mm" INTEGER,
    "weight_g" INTEGER,
    "colour" TEXT,
    "material" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active_asset_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_media" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "alt_en" TEXT NOT NULL DEFAULT '',
    "alt_ar" TEXT NOT NULL DEFAULT '',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets_3d" (
    "id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "status" "asset3d_status" NOT NULL DEFAULT 'processing',
    "source_key" TEXT NOT NULL,
    "source_bytes" INTEGER NOT NULL,
    "declared_width_mm" INTEGER NOT NULL,
    "declared_depth_mm" INTEGER NOT NULL,
    "declared_height_mm" INTEGER NOT NULL,
    "measured_width_mm" INTEGER,
    "measured_depth_mm" INTEGER,
    "measured_height_mm" INTEGER,
    "optimized_key" TEXT,
    "optimized_bytes" INTEGER,
    "lod_keys" TEXT[],
    "report" JSONB,
    "error" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "assets_3d_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE INDEX "categories_parent_id_sort_order_idx" ON "categories"("parent_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "products_slug_key" ON "products"("slug");

-- CreateIndex
CREATE INDEX "products_category_id_status_idx" ON "products"("category_id", "status");

-- CreateIndex
CREATE INDEX "products_vendor_id_status_idx" ON "products"("vendor_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_sku_key" ON "product_variants"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_active_asset_id_key" ON "product_variants"("active_asset_id");

-- CreateIndex
CREATE INDEX "product_variants_product_id_sort_order_idx" ON "product_variants"("product_id", "sort_order");

-- CreateIndex
CREATE INDEX "product_media_product_id_sort_order_idx" ON "product_media"("product_id", "sort_order");

-- CreateIndex
CREATE INDEX "assets_3d_variant_id_created_at_idx" ON "assets_3d"("variant_id", "created_at");

-- CreateIndex
CREATE INDEX "assets_3d_status_idx" ON "assets_3d"("status");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_active_asset_id_fkey" FOREIGN KEY ("active_asset_id") REFERENCES "assets_3d"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets_3d" ADD CONSTRAINT "assets_3d_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Integrity rules the ORM cannot express (plan section 4: dimensions are mandatory, positive mm)
-- ---------------------------------------------------------------------------
ALTER TABLE "product_variants"
  ADD CONSTRAINT "product_variants_dimensions_positive" CHECK ("width_mm" > 0 AND "depth_mm" > 0 AND "height_mm" > 0),
  ADD CONSTRAINT "product_variants_seat_height_valid" CHECK ("seat_height_mm" IS NULL OR ("seat_height_mm" > 0 AND "seat_height_mm" <= "height_mm")),
  ADD CONSTRAINT "product_variants_price_non_negative" CHECK ("price_minor" >= 0),
  ADD CONSTRAINT "product_variants_stock_non_negative" CHECK ("stock" >= 0),
  ADD CONSTRAINT "product_variants_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "assets_3d"
  ADD CONSTRAINT "assets_3d_declared_positive" CHECK ("declared_width_mm" > 0 AND "declared_depth_mm" > 0 AND "declared_height_mm" > 0);

-- ---------------------------------------------------------------------------
-- Single house vendor (ADR 0008). Every product belongs to it until multi-vendor returns.
-- ---------------------------------------------------------------------------
INSERT INTO "vendors" ("id", "legal_name", "trade_name", "country", "trade_licence_number", "trade_licence_file_key",
                       "payout_country", "contact_phone", "status", "reviewed_at", "created_at", "updated_at")
VALUES ('019b0000-0000-7000-8000-000000000001', 'HomeCraft', 'HomeCraft', 'AE', 'HOUSE', 'house-vendor/none',
        'AE', '+971000000000', 'approved', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "platform_settings" ("key", "value", "updated_at")
VALUES ('catalog.houseVendorId', '"019b0000-0000-7000-8000-000000000001"', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- ---------------------------------------------------------------------------
-- The 21 launch categories (plan section 1). Arabic names are drafts pending native review (Q7).
-- ---------------------------------------------------------------------------
INSERT INTO "categories" ("id", "slug", "name_en", "name_ar", "sort_order", "placement", "created_at", "updated_at") VALUES
  (gen_random_uuid(), 'beds-mattresses',          'Beds & mattresses',          'الأسرّة والمراتب',              1,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'tables-chairs',            'Tables & chairs',            'الطاولات والكراسي',             2,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'sofas-armchairs',          'Sofas & armchairs',          'الكنب والكراسي بذراعين',        3,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'desks-desk-chairs',        'Desks & desk chairs',        'المكاتب وكراسي المكتب',         4,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'outdoor',                  'Outdoor',                    'الأثاث الخارجي',                5,  'outdoor',    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'textiles-rugs',            'Textiles & rugs',            'المنسوجات والسجاد',             6,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'storage-organisation',     'Storage & organisation',     'التخزين والتنظيم',              7,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'baby-children',            'Baby & children',            'الرضّع والأطفال',               8,  'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'decoration',               'Decoration',                 'الديكور',                       9,  'on_surface', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'lighting',                 'Lighting',                   'الإضاءة',                       10, 'ceiling',    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'cookware-tableware',       'Cookware & tableware',       'أدوات الطهي والمائدة',          11, 'on_surface', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'bathroom',                 'Bathroom',                   'الحمّام',                       12, 'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'laundry-cleaning',         'Laundry & cleaning',         'الغسيل والتنظيف',               13, 'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'plants-pots',              'Plants & pots',              'النباتات والأصص',               14, 'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'kitchen-appliances',       'Kitchen & appliances',       'المطبخ والأجهزة',               15, 'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'home-improvement',         'Home improvement',           'تحسين المنزل',                  16, 'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'smart-home',               'Smart home',                 'المنزل الذكي',                  17, 'on_surface', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'home-electronics',         'Home electronics',           'الإلكترونيات المنزلية',          18, 'on_surface', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'pet-products',             'Pet products',               'مستلزمات الحيوانات الأليفة',    19, 'floor',      CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'small-storage-organisers', 'Small storage & organisers', 'المنظِّمات والتخزين الصغير',     20, 'on_surface', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'window-treatments',        'Window treatments',          'الستائر وتغطيات النوافذ',       21, 'wall',       CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
