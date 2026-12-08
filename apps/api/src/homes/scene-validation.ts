import { BadRequestException } from "@nestjs/common";
import { polygonAreaMm2 } from "@homecraft/geometry";
import { type Scene, SceneVersionError, migrateScene } from "@homecraft/scene-schema";
import { ErrorCode } from "../common/error-response.js";

/**
 * Validates (and migrates) scene JSON with packages/scene-schema — the single contract shared by
 * the editor, the API and Python (rule 2). Invalid scenes are never stored.
 */
export function validateScene(input: unknown): Scene {
  try {
    return migrateScene(input);
  } catch (error) {
    // Duck-typed: the schema package may resolve its own copy of zod.
    const issues = (error as { name?: string; issues?: { path: PropertyKey[]; message: string }[] })
      .issues;
    if ((error as { name?: string }).name === "ZodError" && Array.isArray(issues)) {
      throw new BadRequestException({
        code: ErrorCode.SCENE_INVALID,
        message: "The plan is not valid",
        details: issues
          .slice(0, 20)
          .map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
      });
    }
    if (error instanceof SceneVersionError) {
      throw new BadRequestException({ code: ErrorCode.SCENE_INVALID, message: error.message });
    }
    throw error;
  }
}

/** Total room area of a scene in mm² (all floors). */
export function sceneAreaMm2(scene: Scene): number {
  return Math.round(
    scene.floors.reduce(
      (sum, f) => sum + f.rooms.reduce((s, r) => s + polygonAreaMm2(r.polygon), 0),
      0,
    ),
  );
}

export function sceneRoomCount(scene: Scene): number {
  return scene.floors.reduce((n, f) => n + f.rooms.length, 0);
}

/** An empty plan: one floor, standard 2.70 m ceiling, nothing drawn yet. */
export function blankScene(): Scene {
  return {
    schemaVersion: 1,
    units: "mm",
    floors: [
      {
        id: "f1",
        name: "Ground floor",
        level: 0,
        ceilingHeight: 2700,
        walls: [],
        openings: [],
        rooms: [],
        items: [],
      },
    ],
  };
}
