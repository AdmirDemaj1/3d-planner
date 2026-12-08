import { cmToMm, inchesToMm, mmToCm, mmToInches } from "@homecraft/geometry";
import type { Unit } from "./store";

/** A stored length (mm) as a number in the user's display unit, for editable inputs. */
export function toDisplay(mm: number, unit: Unit): number {
  const value = unit === "in" ? mmToInches(mm) : mmToCm(mm);
  return Math.round(value * 10) / 10;
}

/** A typed number in the display unit → integer mm, or null if not a positive number. */
export function fromDisplay(input: string, unit: Unit): number | null {
  const value = Number(input.replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  return unit === "in" ? inchesToMm(value) : cmToMm(value);
}
