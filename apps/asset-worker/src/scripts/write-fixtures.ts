// Writes sample GLBs used by the web e2e tests and for manual testing:
//   sofa-2000x900x850.glb       correct size
//   sofa-10pct-too-large.glb    10% larger than declared (must be rejected)
import { mkdirSync, writeFileSync } from "node:fs";
import { boxGlb } from "../test-models.js";

const outDir = new URL("../../../web/e2e/fixtures/", import.meta.url);
mkdirSync(outDir, { recursive: true });
writeFileSync(new URL("sofa-2000x900x850.glb", outDir), await boxGlb([2, 0.85, 0.9]));
writeFileSync(new URL("sofa-10pct-too-large.glb", outDir), await boxGlb([2.2, 0.935, 0.99]));
console.log(`fixtures written to ${outDir.pathname}`);
