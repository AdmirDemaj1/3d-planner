# ADR 0008: Single house vendor, and how the 3D asset pipeline is built

- Status: accepted
- Date: 2026-12-08
- Sprint: 2
- Differs from: plan section 1 (multi-vendor), section 2 ("signed upload URLs", "KTX2 textures"),
  and Sprint 2 ("generates … a thumbnail")

## Context

On 2026-12-08 the product owner decided to **build for a single vendor for now**. Vendor
onboarding and login, and staging/production deployment, come later. Sprint 1's vendor
onboarding code stays, but is not extended.

## Decisions

### 1. One house vendor owns the catalog

- Migration `0003_catalog` seeds an approved vendor "HomeCraft" with the fixed id
  `019b0000-0000-7000-8000-000000000001` (`HOUSE_VENDOR_ID`, and the platform setting
  `catalog.houseVendorId`).
- The **platform admin** manages the catalog in the admin console (`/admin/products`).
- Every product still has a `vendorId` foreign key, so multi-vendor can return without a data
  migration.
- Checkout (Sprint 5) can use a single merchant: no Stripe Connect split payouts are needed while
  this decision stands.

### 2. Uploads go through the API, not presigned S3 URLs

- The admin uploads GLB files (≤ 100 MB) and images (≤ 10 MB) as multipart to the API.
- The API checks file types by their first bytes and stores them in S3.
- With a single trusted uploader this avoids S3 CORS and public-endpoint setup. Presigned uploads
  return with the CDN, when vendors upload again.

### 3. The worker is stateless; the API records results

- The API puts `{assetId, sourceKey, outputPrefix, declaredMm}` on the BullMQ queue
  `asset-processing`, using `jobId = assetId`.
- The worker reads the source from S3, runs the pipeline, writes the LODs to S3 and **returns** a
  result. The schema lives in `packages/jobs`.
- The API listens to `QueueEvents` and writes `Asset3D`, keeping "NestJS owns all business data"
  intact.
- At startup it reconciles assets still marked `processing` with their job state.
- Model problems (invalid file, wrong scale, too large) are a `rejected` result and are not
  retried. Infrastructure errors throw, are retried 3× with backoff, then become `failed`.

### 4. Pipeline steps

1. Khronos glTF validator: any error rejects the file.
2. Measure the world-space bounding box.
3. Scale check: within ±2% per axis (W = X, H = Y, D = Z, per ADR 0005). On failure, the report
   gives plain-language hints: unit mistakes, a model rotated 90°, Z-up exports, or uniform
   mis-scaling.
4. Normalise: a root node scales the model to exactly the declared size, with the origin at the
   bottom centre.
5. `dedup`, `prune`, `weld`.
6. Build three outputs: LOD0 (full detail, textures ≤ 2048 px), LOD1 (50% of triangles, ≤ 1024 px)
   and LOD2 (15%, ≤ 512 px). Each gets `reorder` + `quantize` + **EXT_meshopt_compression**.
7. Reject if LOD0 is over 5 MB.

- Draco-compressed input is accepted (decoded on read). Output uses meshopt, which three.js
  decodes natively through drei `useGLTF`.

### 5. Textures: WebP now, KTX2 later

- KTX2/Basis needs the `toktx` binary (KTX-Software), which is not on npm. For now textures are
  converted to **WebP** with sharp (`EXT_texture_webp`), which all target browsers support.
- Adding KTX2 later is a one-line pipeline change once the worker image ships `toktx`.

### 6. Thumbnails deferred

- Rendering thumbnails needs headless WebGL (a GPU or SwiftShader) in the worker.
- The storefront and admin show the live 3D viewer and the product photos instead.
- Revisit in Sprint 13 alongside the Blender HD renders.

### 7. Dimension overlay labels are DOM, not drei `<Html>`

drei's `<Html>` sometimes failed to render its first portal with React 19. The viewer projects the
3D label anchors each frame and moves plain DOM labels over the canvas instead. This is robust, and
the labels stay accessible and testable.

## Consequences

- Vendor-facing features (portal product management, CSV import, payouts) are paused. Sprint 3's
  admin parts (moderation, category management) remain relevant.
- Changing a variant's W/D/H deactivates its model and automatically re-checks the latest source
  against the new size. A late result for the old size is never activated.
