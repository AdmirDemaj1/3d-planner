import { type DimensionsMm, SCALE_TOLERANCE } from "@homecraft/jobs";

export interface ScaleCheck {
  ok: boolean;
  /** Relative deviation per axis: measured / declared - 1. */
  deviation: { width: number; depth: number; height: number };
  /** Plain-language reason when not ok. */
  reason?: string;
  /** Likely causes, to help the vendor fix the model. */
  hints: string[];
}

const AXES = ["width", "depth", "height"] as const;
type Axis = (typeof AXES)[number];

function near(a: number, b: number, tolerance = SCALE_TOLERANCE): boolean {
  return Math.abs(a / b - 1) <= tolerance;
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

/** Known export mistakes, as the measured/declared ratio they produce on every axis. */
const UNIT_MISTAKES: { ratio: number; hint: string }[] = [
  {
    ratio: 1000,
    hint: "The model looks like it was exported in millimetres; glTF uses metres (1 unit = 1 m).",
  },
  {
    ratio: 100,
    hint: "The model looks like it was exported in centimetres; glTF uses metres (1 unit = 1 m).",
  },
  {
    ratio: 1 / 25.4,
    hint: "The model looks like it was exported in inches; glTF uses metres (1 unit = 1 m).",
  },
  {
    ratio: 1 / 304.8,
    hint: "The model looks like it was exported in feet; glTF uses metres (1 unit = 1 m).",
  },
];

/**
 * Compares a model's measured bounding box with the product's declared size (plan section 4,
 * rule 2: accept within ±2% on every axis, otherwise reject with a clear report).
 * Axes follow ADR 0005: width = X, height = Y (up), depth = Z (the model faces +Z).
 */
export function checkScale(measured: DimensionsMm, declared: DimensionsMm): ScaleCheck {
  const deviation = {
    width: measured.width / declared.width - 1,
    depth: measured.depth / declared.depth - 1,
    height: measured.height / declared.height - 1,
  };
  const off = AXES.filter((axis) => Math.abs(deviation[axis]) > SCALE_TOLERANCE);
  if (off.length === 0) return { ok: true, deviation, hints: [] };

  const describe = (axis: Axis) =>
    `${axis} is ${measured[axis]} mm, declared ${declared[axis]} mm (${deviation[axis] > 0 ? "+" : ""}${pct(deviation[axis])})`;
  const reason = `The model does not match the declared size within ±${pct(SCALE_TOLERANCE)}: ${off.map(describe).join("; ")}.`;

  const hints: string[] = [];
  const ratios = AXES.map((axis) => measured[axis] / declared[axis]);
  const [rw, rd, rh] = ratios as [number, number, number];

  for (const mistake of UNIT_MISTAKES) {
    if (ratios.every((r) => near(r, mistake.ratio, 0.05))) hints.push(mistake.hint);
  }
  if (hints.length === 0 && near(rw, rd, 0.01) && near(rw, rh, 0.01)) {
    hints.push(
      `The whole model is uniformly ${rw > 1 ? "larger" : "smaller"} than declared by ${pct(Math.abs(rw - 1))}. Check the export scale, or the declared dimensions.`,
    );
  }
  if (
    near(measured.width, declared.depth) &&
    near(measured.depth, declared.width) &&
    !near(rw, 1)
  ) {
    hints.push(
      "Width and depth are swapped: the model seems rotated 90° around the vertical axis. It must face +Z.",
    );
  }
  if (
    near(measured.depth, declared.height) &&
    near(measured.height, declared.depth) &&
    !near(rh, 1)
  ) {
    hints.push(
      "Height and depth are swapped: the model seems to be Z-up. glTF is Y-up; re-export with +Y up.",
    );
  }
  return { ok: false, deviation, reason, hints };
}
