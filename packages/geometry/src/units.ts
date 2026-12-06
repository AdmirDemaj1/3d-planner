/**
 * Unit helpers — the ONLY place in the TypeScript codebase where lengths change unit.
 *
 * Rules (plan section 4):
 *  - Storage and the scene JSON use integer millimetres.
 *  - The 3D scene uses 1 unit = 1 metre.
 *  - The UI shows cm or inches by user preference; storage stays mm.
 */

/** An integer number of millimetres. Branded only by convention to keep call sites readable. */
export type Mm = number;
/** A length in metres (3D scene units). */
export type Metres = number;

export const MM_PER_M = 1000;
export const MM_PER_CM = 10;
export const MM_PER_INCH = 25.4;
export const INCHES_PER_FOOT = 12;
export const MM2_PER_M2 = 1_000_000;

export type DisplayUnit = "cm" | "in" | "m" | "ft-in";

/** True when `value` is a finite integer — the only valid shape for a stored length. */
export function isMm(value: unknown): value is Mm {
  return typeof value === "number" && Number.isInteger(value);
}

/** Throws if `value` is not an integer number of millimetres. */
export function assertMm(value: number, label = "value"): asserts value is Mm {
  if (!isMm(value)) {
    throw new RangeError(`${label} must be an integer number of millimetres, got ${value}`);
  }
}

/** Rounds any length in mm to the nearest integer mm (half away from zero). */
export function roundMm(value: number): Mm {
  const rounded = Math.sign(value) * Math.round(Math.abs(value));
  return rounded === 0 ? 0 : rounded;
}

export function mmToM(mm: Mm): Metres {
  return mm / MM_PER_M;
}

/** Metres → integer mm. Rounds, because storage only holds whole millimetres. */
export function mToMm(m: Metres): Mm {
  return roundMm(m * MM_PER_M);
}

export function mmToCm(mm: Mm): number {
  return mm / MM_PER_CM;
}

export function cmToMm(cm: number): Mm {
  return roundMm(cm * MM_PER_CM);
}

export function mmToInches(mm: Mm): number {
  return mm / MM_PER_INCH;
}

export function inchesToMm(inches: number): Mm {
  return roundMm(inches * MM_PER_INCH);
}

/** Feet + inches (e.g. 12'6") → integer mm. */
export function feetInchesToMm(feet: number, inches = 0): Mm {
  return inchesToMm(feet * INCHES_PER_FOOT + inches);
}

/** Area in mm² → m². */
export function mm2ToM2(mm2: number): number {
  return mm2 / MM2_PER_M2;
}

function trimNumber(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  return decimals > 0 ? fixed.replace(/\.?0+$/, "") : fixed;
}

/**
 * Formats a stored length for display. Locale-specific digits are applied by the UI layer;
 * this returns ASCII digits so results are stable in tests and on the server.
 */
export function formatLength(mm: Mm, unit: DisplayUnit, decimals = 1): string {
  switch (unit) {
    case "cm":
      return `${trimNumber(mmToCm(mm), decimals)} cm`;
    case "m":
      return `${trimNumber(mmToM(mm), Math.max(decimals, 2))} m`;
    case "in":
      return `${trimNumber(mmToInches(mm), decimals)} in`;
    case "ft-in": {
      const totalInches = Math.round(mmToInches(Math.abs(mm)));
      const feet = Math.floor(totalInches / INCHES_PER_FOOT);
      const inches = totalInches % INCHES_PER_FOOT;
      return `${mm < 0 ? "-" : ""}${feet}' ${inches}"`;
    }
  }
}

/** Formats an area in mm² as m² (e.g. "15.12 m²"). */
export function formatAreaM2(areaMm2: number, decimals = 2): string {
  return `${mm2ToM2(areaMm2).toFixed(decimals)} m²`;
}
