/**
 * Virtual tour physics (Sprint 12): a person-sized capsule moved by Rapier's kinematic character
 * controller through colliders built from the scene (walls split around doors and windows, and
 * furniture boxes). Plain TypeScript, no React: the tour view and the unit tests run the same code.
 *
 * Units: the scene is stored in mm; everything here is metres (1 unit = 1 m, plan section 4).
 */
import type RAPIER from "@dimforge/rapier3d-compat";
import { mmToM } from "@homecraft/geometry";
import type { Floor, PlacedItem } from "@homecraft/scene-schema";
import type { VariantSize } from "../planner/placement";
import { wallPieces } from "../planner/wall-pieces";

type Rapier = typeof RAPIER;
export type Vec3 = [number, number, number];

/** The walking person: 1.75 m tall, 50 cm across (passes a 70 cm gap, not a 40 cm one). */
export const AVATAR_HEIGHT_M = 1.75;
export const AVATAR_RADIUS_M = 0.25;
export const DEFAULT_EYE_M = 1.6;
export const WALK_MPS = 1.4;
export const RUN_MPS = 3.0;
const SKIN_M = 0.01;
const HALF_HEIGHT_M = AVATAR_HEIGHT_M / 2 - AVATAR_RADIUS_M;
/** Rugs this low are walked over (they get no collider). */
const RUG_M = 0.04;

/** An oriented box collider (metres; rotY in radians about +Y, as in the 3D view). */
export interface BoxCollider {
  id: string;
  kind: "wall" | "item";
  centre: Vec3;
  half: Vec3;
  rotY: number;
}

/**
 * Colliders for one floor: wall pieces (doorways stay open, the wall under a window stays solid)
 * and every item the person could bump into. Rugs and pieces entirely above head height are left
 * out.
 */
export function tourColliders(
  floor: Floor,
  sizes: (item: PlacedItem) => VariantSize | undefined,
): BoxCollider[] {
  const out: BoxCollider[] = wallPieces(floor).map((p) => ({
    id: p.key,
    kind: "wall",
    centre: p.centre,
    half: [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2],
    rotY: p.rotY,
  }));
  for (const item of floor.items) {
    const s = sizes(item);
    if (!s) continue;
    const y0 = item.pos[1];
    const y1 = y0 + s.heightMm;
    if (s.placement === "floor" && s.heightMm <= RUG_M * 1000) continue; // rugs
    if (mmToM(y0) >= AVATAR_HEIGHT_M) continue; // pendants and high shelves
    out.push({
      id: item.id,
      kind: "item",
      centre: [mmToM(item.pos[0]), mmToM((y0 + y1) / 2), mmToM(item.pos[2])],
      half: [mmToM(s.widthMm) / 2, mmToM(s.heightMm) / 2, mmToM(s.depthMm) / 2],
      rotY: (item.rotY * Math.PI) / 180,
    });
  }
  return out;
}

/** Movement intent for one step: forward/right in −1…1 relative to the heading. */
export interface TourInput {
  forward: number;
  right: number;
  run?: boolean;
}

const yRotation = (a: number) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });

/**
 * The tour's physics world. `yaw` is the heading in radians: 0 looks towards −Z (the three.js
 * camera default), positive turns left (counter-clockwise seen from above).
 *
 * A floor is flat (one level; rugs have no collider), so the person stays at floor height: no
 * gravity, no ground contact to fight with. Only horizontal movement is resolved.
 */
export class TourWorld {
  readonly world: RAPIER.World;
  yaw = 0;
  /** Horizontal speed of the last step (m/s), for the walk animation. */
  speed = 0;
  private readonly R: Rapier;
  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly shape: RAPIER.Capsule;

  constructor(R: Rapier, colliders: readonly BoxCollider[], start: [number, number]) {
    this.R = R;
    this.world = new R.World({ x: 0, y: 0, z: 0 });
    for (const c of colliders) {
      this.world.createCollider(
        R.ColliderDesc.cuboid(c.half[0], c.half[1], c.half[2])
          .setTranslation(c.centre[0], c.centre[1], c.centre[2])
          .setRotation(yRotation(c.rotY)),
      );
    }
    this.shape = new R.Capsule(HALF_HEIGHT_M, AVATAR_RADIUS_M);
    this.body = this.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(start[0], this.centreY(), start[1]),
    );
    this.collider = this.world.createCollider(
      R.ColliderDesc.capsule(HALF_HEIGHT_M, AVATAR_RADIUS_M),
      this.body,
    );
    this.controller = this.world.createCharacterController(SKIN_M);
    this.controller.setSlideEnabled(true);
    this.world.step();
  }

  private centreY(): number {
    return HALF_HEIGHT_M + AVATAR_RADIUS_M + SKIN_M;
  }

  /** Feet position (metres): x, y (floor level), z. */
  position(): Vec3 {
    const t = this.body.translation();
    return [t.x, t.y - HALF_HEIGHT_M - AVATAR_RADIUS_M - SKIN_M, t.z];
  }

  /** Moves the person for `dt` seconds; walls and furniture stop them, they slide along. */
  step(input: TourInput, dt: number): void {
    const d = Math.min(dt, 0.1); // a long frame (tab in background) must not tunnel
    const f = Math.max(-1, Math.min(1, input.forward));
    const r = Math.max(-1, Math.min(1, input.right));
    const len = Math.hypot(f, r);
    const speed = (input.run ? RUN_MPS : WALK_MPS) * Math.min(1, len);
    const nf = len > 0 ? f / len : 0;
    const nr = len > 0 ? r / len : 0;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Forward is (−sin, −cos); right is (cos, −sin).
    const vx = (-sin * nf + cos * nr) * speed;
    const vz = (-cos * nf - sin * nr) * speed;
    this.controller.computeColliderMovement(this.collider, { x: vx * d, y: 0, z: vz * d });
    const m = this.controller.computedMovement();
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: this.centreY(), z: t.z + m.z });
    this.world.timestep = d;
    this.world.step();
    this.speed = d > 0 ? Math.hypot(m.x, m.z) / d : 0;
  }

  /** True when the person fits standing at (x, z) without touching anything. */
  isFree(x: number, z: number): boolean {
    return (
      this.world.intersectionWithShape(
        { x, y: this.centreY(), z },
        { x: 0, y: 0, z: 0, w: 1 },
        this.shape,
        undefined,
        undefined,
        this.collider,
      ) === null
    );
  }

  /** The free standing spot nearest (x, z), searching outwards up to `radius` metres. */
  freeSpotNear(x: number, z: number, radius = 3): [number, number] | null {
    if (this.isFree(x, z)) return [x, z];
    const step = 0.1;
    for (let ring = 1; ring * step <= radius; ring++) {
      const n = Math.max(8, Math.round((2 * Math.PI * ring) / 1.5));
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n;
        const px = x + Math.cos(a) * ring * step;
        const pz = z + Math.sin(a) * ring * step;
        if (this.isFree(px, pz)) return [px, pz];
      }
    }
    return null;
  }

  /** Moves the person to the free spot nearest (x, z); returns where they landed. */
  teleport(x: number, z: number, yaw?: number): Vec3 | null {
    const spot = this.freeSpotNear(x, z);
    if (!spot) return null;
    this.body.setTranslation({ x: spot[0], y: this.centreY(), z: spot[1] }, true);
    if (yaw !== undefined) this.yaw = yaw;
    this.world.step();
    return this.position();
  }

  /**
   * How far a ray from `from` along `dir` (unit vector) travels before it hits a wall or a piece of
   * furniture, up to `max` metres. Keeps the third-person camera on this side of walls.
   */
  clearance(from: Vec3, dir: Vec3, max: number): number {
    const hit = this.world.castRay(
      new this.R.Ray({ x: from[0], y: from[1], z: from[2] }, { x: dir[0], y: dir[1], z: dir[2] }),
      max,
      true,
      undefined,
      undefined,
      this.collider,
    );
    return hit ? hit.timeOfImpact : max;
  }

  dispose(): void {
    this.world.removeCharacterController(this.controller);
    this.world.free();
  }
}

let rapier: Promise<Rapier> | null = null;

/** Loads Rapier (WebAssembly) once. */
export function loadRapier(): Promise<Rapier> {
  rapier ??= import("@dimforge/rapier3d-compat").then(async (m) => {
    const R = (m.default ?? m) as Rapier;
    await R.init();
    return R;
  });
  return rapier;
}
