/** Floor and wall finish presets (stored by id in the scene; colours are for rendering only). */

export const FLOOR_MATERIALS = {
  oak: "#c8a27a",
  walnut: "#7a5537",
  "light-tile": "#e6e1d8",
  marble: "#efece7",
  concrete: "#a9a59f",
  carpet: "#b8b0a3",
} as const;

export const WALL_FINISHES = {
  white: "#f6f4ef",
  "warm-white": "#f0e9dd",
  sand: "#e1d2b8",
  sage: "#b7c3aa",
  "dusty-blue": "#a8b8c8",
  charcoal: "#57534e",
} as const;

export type FloorMaterial = keyof typeof FLOOR_MATERIALS;
export type WallFinish = keyof typeof WALL_FINISHES;

export const DEFAULT_FLOOR: FloorMaterial = "oak";
export const DEFAULT_WALL: WallFinish = "white";

export function floorColour(id: string | undefined): string {
  return FLOOR_MATERIALS[(id ?? DEFAULT_FLOOR) as FloorMaterial] ?? FLOOR_MATERIALS[DEFAULT_FLOOR];
}

export function wallColour(id: string | undefined): string {
  return WALL_FINISHES[(id ?? DEFAULT_WALL) as WallFinish] ?? WALL_FINISHES[DEFAULT_WALL];
}
