import { z } from "zod";

/**
 * Scene JSON — schema version 1.
 *
 * Conventions (see docs/adr/0005-coordinate-system.md):
 *  - Every length is an integer number of millimetres.
 *  - 2D plan points are [x, z]; the 3D world is y-up, so a plan point maps to world (x, 0, z).
 *  - Item `pos` is [x, y, z] mm where y is the elevation of the item's bottom-centre origin.
 *  - Rotations are degrees around +Y, in [0, 360).
 *
 * Any breaking change MUST bump SCHEMA_VERSION and add a migration in migrations.ts.
 */
export const SCHEMA_VERSION = 1 as const;

const id = z.string().min(1).max(64);

/** Integer millimetres. */
export const mm = z.int().describe("Integer millimetres");
/** Strictly positive integer millimetres. */
export const positiveMm = z.int().positive().describe("Integer millimetres, > 0");
/** Non-negative integer millimetres. */
export const nonNegativeMm = z.int().nonnegative().describe("Integer millimetres, >= 0");

export const planPoint = z.tuple([mm, mm]).describe("2D plan point [x, z] in mm");
export const worldPointMm = z.tuple([mm, mm, mm]).describe("3D point [x, y, z] in mm, y up");

export const wall = z
  .strictObject({
    id,
    a: planPoint,
    b: planPoint,
    thickness: positiveMm,
    height: positiveMm.optional().describe("Overrides the floor ceiling height for this wall"),
    // Additive, optional (Sprint 7): older scenes stay valid, so schemaVersion stays 1.
    material: z.string().max(64).optional().describe("Wall finish preset, e.g. 'warm-white'"),
  })
  .refine((w) => w.a[0] !== w.b[0] || w.a[1] !== w.b[1], {
    message: "Wall start and end points must differ",
    path: ["b"],
  });

export const doorSwing = z.enum([
  "in-left",
  "in-right",
  "out-left",
  "out-right",
  "sliding",
  "none",
]);

export const opening = z.strictObject({
  id,
  wallId: id,
  type: z.enum(["door", "window"]),
  offset: nonNegativeMm.describe("Distance from wall point `a` to the near edge of the opening"),
  width: positiveMm,
  height: positiveMm,
  sillHeight: nonNegativeMm.optional().describe("Windows: height of the sill above the floor"),
  swing: doorSwing.optional(),
});

export const roomType = z.enum([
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
]);

/** Style of a room (Sprint 9): read from photos or entered by the user; used for recommendations. */
export const styleProfile = z.strictObject({
  summary: z.string().max(200).optional(),
  styles: z.array(z.string().min(1).max(40)).max(5).optional(),
  colours: z.array(z.string().min(1).max(40)).max(8).optional(),
  materials: z.array(z.string().min(1).max(40)).max(8).optional(),
});

export const room = z.strictObject({
  id,
  type: roomType,
  name: z.string().max(80).optional(),
  polygon: z.array(planPoint).min(3),
  floorMaterial: z.string().max(64).optional(),
  // Additive, optional (Sprint 9): schemaVersion stays 1.
  style: styleProfile.optional(),
});

export const itemPlacement = z.enum(["floor", "wall", "ceiling", "on_surface", "outdoor"]);

/**
 * A shopper's own item (added 2026-12-09): furniture they already have, placed at its true size.
 * It is never priced or sold. The size lives in the scene so every viewer can render it.
 */
export const customItem = z.strictObject({
  name: z.string().trim().min(1).max(80),
  widthMm: positiveMm.max(20_000),
  depthMm: positiveMm.max(20_000),
  heightMm: positiveMm.max(10_000),
  placement: itemPlacement,
  colour: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  ownItemId: id.optional().describe("The shopper's library item it was placed from"),
});

export const placedItem = z
  .strictObject({
    id,
    // Exactly one of `variantId` (a catalog product) or `custom` (the shopper's own item).
    // Additive: every older scene has `variantId`, so schemaVersion stays 1.
    variantId: id.optional(),
    custom: customItem.optional(),
    pos: worldPointMm,
    rotY: z.number().min(0).lt(360).describe("Degrees around +Y"),
    wallId: id.nullable().optional(),
    locked: z.boolean().optional(),
  })
  .refine((i) => (i.variantId === undefined) !== (i.custom === undefined), {
    message: "An item needs exactly one of variantId or custom",
    path: ["variantId"],
  });

export const calibration = z.strictObject({
  mmPerPx: z.number().positive().max(1000).describe("Scale of the source drawing"),
  source: z.enum(["dimension_text", "user_line"]),
  referenceMm: positiveMm.optional().describe("Known length used for a user-drawn line"),
});

export const floor = z
  .strictObject({
    id,
    name: z.string().max(80).optional(),
    level: z.int().optional().describe("0 = ground floor"),
    ceilingHeight: positiveMm,
    // Additive, optional (Sprint 8): set when the floor came from an uploaded plan.
    calibration: calibration.optional().describe("How an uploaded plan was scaled"),
    walls: z.array(wall),
    openings: z.array(opening),
    rooms: z.array(room),
    items: z.array(placedItem),
  })
  .superRefine((f, ctx) => {
    // Ids must be unique across every element type on a floor.
    const seen = new Set<string>();
    const groups = [
      ["walls", f.walls],
      ["openings", f.openings],
      ["rooms", f.rooms],
      ["items", f.items],
    ] as const;
    for (const [key, list] of groups) {
      list.forEach((el, index) => {
        if (seen.has(el.id)) {
          ctx.addIssue({
            code: "custom",
            message: `Duplicate id "${el.id}"`,
            path: [key, index, "id"],
          });
        }
        seen.add(el.id);
      });
    }

    const walls = new Map(f.walls.map((w) => [w.id, w]));

    f.openings.forEach((o, index) => {
      const w = walls.get(o.wallId);
      if (!w) {
        ctx.addIssue({
          code: "custom",
          message: `Opening references unknown wall "${o.wallId}"`,
          path: ["openings", index, "wallId"],
        });
        return;
      }
      const wallLength = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (o.offset + o.width > wallLength) {
        ctx.addIssue({
          code: "custom",
          message: `Opening extends past the end of wall "${w.id}" (${o.offset + o.width} mm > ${Math.round(wallLength)} mm)`,
          path: ["openings", index, "width"],
        });
      }
      const wallHeight = w.height ?? f.ceilingHeight;
      if ((o.sillHeight ?? 0) + o.height > wallHeight) {
        ctx.addIssue({
          code: "custom",
          message: `Opening is taller than wall "${w.id}"`,
          path: ["openings", index, "height"],
        });
      }
    });

    f.items.forEach((item, index) => {
      if (item.wallId != null && !walls.has(item.wallId)) {
        ctx.addIssue({
          code: "custom",
          message: `Item references unknown wall "${item.wallId}"`,
          path: ["items", index, "wallId"],
        });
      }
    });
  });

export const scene = z.strictObject({
  schemaVersion: z.literal(SCHEMA_VERSION),
  units: z.literal("mm"),
  floors: z.array(floor).min(1),
});

export type PlanPointMm = z.infer<typeof planPoint>;
export type Wall = z.infer<typeof wall>;
export type Opening = z.infer<typeof opening>;
export type DoorSwing = z.infer<typeof doorSwing>;
export type RoomType = z.infer<typeof roomType>;
export type Room = z.infer<typeof room>;
export type PlacedItem = z.infer<typeof placedItem>;
export type CustomItem = z.infer<typeof customItem>;
export type StyleProfile = z.infer<typeof styleProfile>;
export type ItemPlacement = z.infer<typeof itemPlacement>;
export type Floor = z.infer<typeof floor>;
export type Calibration = z.infer<typeof calibration>;
export type Scene = z.infer<typeof scene>;
