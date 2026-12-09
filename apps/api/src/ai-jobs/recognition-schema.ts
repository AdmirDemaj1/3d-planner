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

const short = z.string().min(1).max(40);

/** Room photo analysis result (cameras per photo, optional style), as stored on the job. */
export const roomPhotosSchema = z.object({
  photos: z
    .array(
      z.object({
        index: z.int().min(0).max(5),
        width: z.int().positive().max(10_000),
        height: z.int().positive().max(10_000),
        f: z.number().positive().max(100_000).nullable(),
        cx: z.number().finite().nullable(),
        cy: z.number().finite().nullable(),
        rWc: z.array(z.array(z.number().finite()).length(3)).length(3).nullable(),
        confidence: z.number().min(0).max(1),
        focalSource: z.string().max(32).nullable(),
        error: z.string().max(64).nullable().optional(),
      }),
    )
    .min(1)
    .max(6),
  style: z
    .object({
      summary: z.string().max(200),
      styles: z.array(short).max(5),
      colours: z.array(short).max(8),
      materials: z.array(short).max(8),
      existingItems: z.array(short).max(12),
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
});
export type RoomPhotos = z.infer<typeof roomPhotosSchema>;

const pixel = z.tuple([z.number().finite(), z.number().finite()]);

/** What the user tapped and measured (validated here: nested bodies are not class-validated). */
export const acceptRoomSchema = z.object({
  taps: z
    .array(
      z.object({
        photo: z.int().min(0).max(5),
        floor: z.array(pixel).min(2).max(4),
        ceiling: z
          .object({ corner: z.int().min(0).max(3), point: pixel })
          .nullable()
          .optional(),
      }),
    )
    .min(1)
    .max(6),
  measurement: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("wall_length"),
      mm: z.int().min(500).max(30_000),
      wall: z.int().min(0).max(3),
    }),
    z.object({ kind: z.literal("ceiling_height"), mm: z.int().min(2000).max(6000) }),
  ]),
  style: z
    .object({
      summary: z.string().max(200).optional(),
      styles: z.array(short).max(5).optional(),
      colours: z.array(short).max(8).optional(),
      materials: z.array(short).max(8).optional(),
    })
    .optional(),
  keepItems: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        widthMm: z.int().min(10).max(20_000),
        depthMm: z.int().min(10).max(20_000),
        heightMm: z.int().min(1).max(10_000),
      }),
    )
    .max(20)
    .optional(),
});
export type AcceptRoom = z.infer<typeof acceptRoomSchema>;

const tier = z.enum(["budget", "balanced", "premium"]);

/** The designer's answer (services/ai), validated before anything is saved (rule 4). */
export const designResultSchema = z.object({
  brief: z.object({
    roomUse: z.string().max(30),
    styles: z.array(z.string().max(30)).max(10),
    colours: z.array(z.string().max(30)).max(10),
    mustHaves: z.array(z.string().max(30)).max(20),
    avoid: z.array(z.string().max(30)).max(20),
    budgetMinMinor: z.int().min(0),
    budgetMaxMinor: z.int().min(0),
    summary: z.string().max(400),
  }),
  proposals: z
    .array(
      z.object({
        tier,
        title: z.string().max(40),
        totalMinor: z.int().min(0),
        rationale: z.string().max(600),
        warnings: z.array(z.string().max(80)).max(50),
        items: z
          .array(
            z.object({
              variantId: z.string().min(1).max(64),
              kind: z.string().max(30),
              title: z.string().max(200),
              pos: z.tuple([z.int(), z.int(), z.int()]),
              rotY: z.number().min(0).max(360),
              wallId: z.string().max(64).nullable().optional(),
              priceMinor: z.int().min(0),
              reason: z.string().max(400),
            }),
          )
          .max(60),
      }),
    )
    .max(3),
  warnings: z.array(z.string().max(80)).max(50),
  llm: z
    .object({
      model: z.string().max(64),
      inputTokens: z.int().min(0),
      outputTokens: z.int().min(0),
      costUsd: z.number().min(0),
    })
    .nullable()
    .optional(),
});
export type DesignResult = z.infer<typeof designResultSchema>;
