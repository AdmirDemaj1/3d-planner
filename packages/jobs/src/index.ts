import { z } from "zod";

/**
 * Asset processing (plan section 4, rule 2): validate an uploaded GLB/glTF, check its measured
 * bounding box against the declared size (±2%), normalise it, compress it and build LODs.
 *
 * The worker is stateless: it reads the source from object storage, writes outputs back to object
 * storage and returns a result. The API (which owns all business data) records the result.
 */
export const ASSET_QUEUE = "asset-processing";

export const SCALE_TOLERANCE = 0.02;
/** Optimised model budget (Sprint 2 acceptance: "under 5 MB"). */
export const MAX_OPTIMIZED_BYTES = 5 * 1024 * 1024;
/** Upload limit for source models. */
export const MAX_SOURCE_BYTES = 100 * 1024 * 1024;

const positiveMm = z.int().positive();

export const dimensionsMm = z.object({
  width: positiveMm,
  depth: positiveMm,
  height: positiveMm,
});
export type DimensionsMm = z.infer<typeof dimensionsMm>;

export const assetJobData = z.object({
  assetId: z.string().min(1),
  sourceKey: z.string().min(1),
  /** Prefix under which outputs are written, e.g. `assets/<assetId>/`. */
  outputPrefix: z.string().min(1),
  declaredMm: dimensionsMm,
});
export type AssetJobData = z.infer<typeof assetJobData>;

export const pipelineCheck = z.object({
  code: z.string(),
  ok: z.boolean(),
  message: z.string(),
});
export type PipelineCheck = z.infer<typeof pipelineCheck>;

export const assetJobResult = z.object({
  status: z.enum(["ready", "rejected"]),
  /** Human-readable reason, set when rejected. */
  reason: z.string().optional(),
  measuredMm: dimensionsMm.nullable(),
  optimizedKey: z.string().optional(),
  optimizedBytes: z.int().nonnegative().optional(),
  lodKeys: z.array(z.string()),
  report: z.object({
    validation: z.object({
      errors: z.int(),
      warnings: z.int(),
      messages: z.array(z.object({ code: z.string(), message: z.string(), severity: z.int() })),
    }),
    /** Relative deviation per axis, e.g. 0.1 = 10% larger than declared. */
    deviation: z.object({ width: z.number(), depth: z.number(), height: z.number() }).nullable(),
    checks: z.array(pipelineCheck),
    hints: z.array(z.string()),
    output: z
      .object({
        bytes: z.array(z.int()),
        triangles: z.array(z.int()),
        textures: z.int(),
      })
      .optional(),
    timingsMs: z.record(z.string(), z.number()),
  }),
});
export type AssetJobResult = z.infer<typeof assetJobResult>;
