import { type Document, NodeIO, getBounds } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import {
  cloneDocument,
  dedup,
  prune,
  quantize,
  reorder,
  simplify,
  textureCompress,
  weld,
} from "@gltf-transform/functions";
import {
  type AssetJobResult,
  type DimensionsMm,
  MAX_OPTIMIZED_BYTES,
  type PipelineCheck,
} from "@homecraft/jobs";
import draco3d from "draco3dgltf";
import validator from "gltf-validator";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { checkScale } from "./scale-check.js";

/** LOD levels: full detail, then simplified copies (plan: "2 LODs"). */
export const LOD_LEVELS = [
  { ratio: 1, maxTexture: 2048 },
  { ratio: 0.5, maxTexture: 1024 },
  { ratio: 0.15, maxTexture: 512 },
] as const;

let ioPromise: Promise<NodeIO> | null = null;

/** glTF I/O with every extension we may meet in vendor files (Draco and meshopt in, meshopt out). */
export function createIO(): Promise<NodeIO> {
  ioPromise ??= (async () => {
    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
    return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      "draco3d.decoder": await draco3d.createDecoderModule(),
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
    });
  })();
  return ioPromise;
}

export interface PipelineOutput {
  result: Omit<AssetJobResult, "optimizedKey" | "lodKeys" | "optimizedBytes">;
  /** Optimised GLBs, most detailed first (index 0 = LOD0). Empty when rejected. */
  lods: Uint8Array[];
}

type Report = AssetJobResult["report"];

function mm(metres: number): number {
  return Math.round(metres * 1000);
}

/** World-space bounding box of the default scene, in integer millimetres. */
export function measure(
  doc: Document,
): { size: DimensionsMm; min: number[]; max: number[] } | null {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  if (!scene) return null;
  const { min, max } = getBounds(scene);
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return null;
  const size = {
    width: mm(max[0]! - min[0]!),
    height: mm(max[1]! - min[1]!),
    depth: mm(max[2]! - min[2]!),
  };
  if (size.width <= 0 || size.height <= 0 || size.depth <= 0) return null;
  return { size, min, max };
}

/**
 * Wraps the scene in a root node that scales the model to exactly the declared size and puts
 * its origin at the bottom centre (plan section 4, rule 2). Runs only after the ±2% check passed,
 * so the per-axis correction is at most 2%.
 */
export function normalize(doc: Document, declared: DimensionsMm): void {
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]!;
  const { min, max } = getBounds(scene);
  const sx = declared.width / 1000 / (max[0]! - min[0]!);
  const sy = declared.height / 1000 / (max[1]! - min[1]!);
  const sz = declared.depth / 1000 / (max[2]! - min[2]!);
  const cx = (min[0]! + max[0]!) / 2;
  const cz = (min[2]! + max[2]!) / 2;

  const root = doc
    .createNode("HomeCraftNormalized")
    .setScale([sx, sy, sz])
    .setTranslation([-cx * sx, -min[1]! * sy, -cz * sz]);
  for (const child of scene.listChildren()) {
    scene.removeChild(child);
    root.addChild(child);
  }
  scene.addChild(root);
  doc.getRoot().setDefaultScene(scene);
}

function triangleCount(doc: Document): number {
  let total = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const position = prim.getAttribute("POSITION");
      total += Math.floor((indices ? indices.getCount() : (position?.getCount() ?? 0)) / 3);
    }
  }
  return total;
}

async function buildLod(
  io: NodeIO,
  base: Document,
  level: (typeof LOD_LEVELS)[number],
): Promise<{ glb: Uint8Array; triangles: number }> {
  const doc = cloneDocument(base);
  await doc.transform(
    ...(level.ratio < 1
      ? [simplify({ simplifier: MeshoptSimplifier, ratio: level.ratio, error: 0.01 })]
      : []),
    textureCompress({
      encoder: sharp,
      targetFormat: "webp",
      resize: [level.maxTexture, level.maxTexture],
    }),
    reorder({ encoder: MeshoptEncoder }),
    quantize(),
    prune(),
  );
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  return { glb: await io.writeBinary(doc), triangles: triangleCount(doc) };
}

/** Runs validation → measurement → scale check → normalisation → optimisation → LODs. */
export async function processModel(
  source: Uint8Array,
  declared: DimensionsMm,
): Promise<PipelineOutput> {
  const timings: Record<string, number> = {};
  const time = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      timings[label] = Math.round(performance.now() - start);
    }
  };
  const checks: PipelineCheck[] = [];
  const report: Report = {
    validation: { errors: 0, warnings: 0, messages: [] },
    deviation: null,
    checks,
    hints: [],
    timingsMs: timings,
  };
  const reject = (reason: string, measuredMm: DimensionsMm | null = null): PipelineOutput => ({
    result: { status: "rejected", reason, measuredMm, report },
    lods: [],
  });

  // 1. glTF validator (Khronos). Errors reject; warnings are reported.
  const validation = await time("validate", () =>
    validator
      .validateBytes(source, {
        maxIssues: 50,
        externalResourceFunction: () =>
          Promise.reject(new Error("External resources are not allowed; upload a single .glb")),
      })
      // The validator throws (instead of reporting) when the bytes are not glTF at all.
      .catch((error: unknown) => ({
        issues: {
          numErrors: 1,
          numWarnings: 0,
          numInfos: 0,
          numHints: 0,
          truncated: false,
          messages: [
            {
              code: "UNRECOGNIZED_FORMAT",
              message: String((error as Error)?.message ?? error).replace(/^Invalid data: /, ""),
              severity: 0,
            },
          ],
        },
      })),
  );
  report.validation = {
    errors: validation.issues.numErrors,
    warnings: validation.issues.numWarnings,
    messages: validation.issues.messages
      .slice(0, 20)
      .map((m) => ({ code: m.code, message: m.message, severity: m.severity })),
  };
  const valid = validation.issues.numErrors === 0;
  checks.push({
    code: "gltf.valid",
    ok: valid,
    message: valid
      ? `Valid glTF (${validation.issues.numWarnings} warnings)`
      : `${validation.issues.numErrors} glTF validation errors`,
  });
  if (!valid) {
    const first = report.validation.messages.find((m) => m.severity === 0);
    return reject(`The file is not a valid glTF/GLB model${first ? `: ${first.message}` : "."}`);
  }

  // 2. Read and measure.
  const io = await createIO();
  const doc = await time("read", () => io.readBinary(source));
  const measured = measure(doc);
  checks.push({
    code: "geometry.present",
    ok: measured !== null,
    message: measured ? "Model has geometry" : "Model has no visible geometry",
  });
  if (!measured) return reject("The model has no geometry to measure.");

  // 3. Scale check (±2% per axis).
  const scale = checkScale(measured.size, declared);
  report.deviation = scale.deviation;
  report.hints = scale.hints;
  checks.push({
    code: "scale.within_tolerance",
    ok: scale.ok,
    message: scale.ok
      ? `Measured ${measured.size.width} × ${measured.size.depth} × ${measured.size.height} mm matches the declared size`
      : (scale.reason ?? "Scale check failed"),
  });
  if (!scale.ok) return reject(scale.reason!, measured.size);

  // 4. Normalise to the exact declared size, origin bottom-centre, then clean up.
  await time("normalize", async () => {
    normalize(doc, declared);
    await doc.transform(dedup(), prune(), weld());
  });
  const after = measure(doc)!;
  checks.push({
    code: "normalized",
    ok: true,
    message: `Normalised to ${after.size.width} × ${after.size.depth} × ${after.size.height} mm, origin at bottom centre`,
  });

  // 5. Optimise and build LODs.
  const built = await time("optimize", async () => {
    const out = [];
    for (const level of LOD_LEVELS) out.push(await buildLod(io, doc, level));
    return out;
  });
  const lods = built.map((b) => b.glb);
  report.output = {
    bytes: lods.map((l) => l.byteLength),
    triangles: built.map((b) => b.triangles),
    textures: doc.getRoot().listTextures().length,
  };

  const lod0 = lods[0]!;
  const withinBudget = lod0.byteLength <= MAX_OPTIMIZED_BYTES;
  checks.push({
    code: "size.within_budget",
    ok: withinBudget,
    message: `Optimised model is ${(lod0.byteLength / 1024 / 1024).toFixed(2)} MB (budget ${MAX_OPTIMIZED_BYTES / 1024 / 1024} MB)`,
  });
  if (!withinBudget) {
    return reject(
      `The optimised model is ${(lod0.byteLength / 1024 / 1024).toFixed(1)} MB, above the ${MAX_OPTIMIZED_BYTES / 1024 / 1024} MB budget. Reduce polygons or texture sizes.`,
      measured.size,
    );
  }

  return { result: { status: "ready", measuredMm: measured.size, report }, lods };
}
