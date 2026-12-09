import { z } from "zod";

/**
 * Shape of the vision service's plan recognition result, as stored on the job. Rule 4: AI and
 * vision output is untrusted until validated, so the API checks it before saving and again
 * (as geometry and scene schema) when the user accepts it.
 */
const coord = z.number().finite().min(-1e5).max(1e5);
const point = z.tuple([coord, coord]);
const confidence = z.number().min(0).max(1);
const id = z.string().min(1).max(64);

export const recognizedPlanSchema = z.object({
  imageWidth: z.int().positive().max(20_000),
  imageHeight: z.int().positive().max(20_000),
  wallThicknessPx: z.number().positive().max(1000),
  walls: z
    .array(
      z.object({
        id,
        a: point,
        b: point,
        thicknessPx: z.number().positive().max(2000),
        confidence,
      }),
    )
    .max(2000),
  openings: z
    .array(
      z.object({
        id,
        wallId: id,
        type: z.enum(["door", "window"]),
        offsetPx: z.number().finite().min(0),
        widthPx: z.number().finite().positive(),
        swing: z
          .enum(["in-left", "in-right", "out-left", "out-right", "sliding", "none"])
          .nullable()
          .optional(),
        confidence,
      }),
    )
    .max(2000),
  rooms: z
    .array(
      z.object({
        id,
        polygon: z.array(point).min(3).max(500),
        type: z.enum([
          "living",
          "bedroom",
          "kids",
          "kitchen",
          "dining",
          "bathroom",
          "office",
          "hallway",
          "balcony",
          "storage",
          "laundry",
          "outdoor",
          "other",
        ]),
        name: z.string().max(80).nullable().optional(),
        confidence,
      }),
    )
    .max(500),
  dimensions: z
    .array(
      z.object({
        text: z.string().max(40),
        valueMm: z.int().min(1).max(100_000),
        a: point,
        b: point,
        lengthPx: z.number().nullable().optional(),
        mmPerPx: z.number().nullable().optional(),
      }),
    )
    .max(500),
  scale: z
    .object({
      mmPerPx: z.number().positive().max(1000),
      source: z.literal("dimension_text"),
      confidence,
      samples: z.int().min(0),
    })
    .nullable(),
  warnings: z.array(z.string().max(64)).max(50),
  llm: z
    .object({
      model: z.string().max(64),
      inputTokens: z.int().min(0),
      outputTokens: z.int().min(0),
      costUsd: z.number().min(0),
    })
    .nullable()
    .optional(),
  sourceTransform: z.array(z.array(z.number().finite()).length(3)).length(2),
});

export type RecognizedPlan = z.infer<typeof recognizedPlanSchema>;
