import { z } from "zod";
import { SCHEMA_VERSION, scene } from "./schema.js";

/**
 * JSON Schema (draft 2020-12) of the scene contract, describing accepted *input*.
 * Python generates its Pydantic models from this export (services/ai).
 * Cross-reference rules (unique ids, opening fits its wall, …) are not expressible in
 * JSON Schema; Python must re-implement them or call the shared fit-check code.
 */
export function sceneJsonSchema(): Record<string, unknown> {
  return {
    ...z.toJSONSchema(scene, { target: "draft-2020-12", io: "input" }),
    $id: `https://homecraft.dev/schemas/scene.v${SCHEMA_VERSION}.schema.json`,
    title: `HomeCraft Scene v${SCHEMA_VERSION}`,
  };
}
