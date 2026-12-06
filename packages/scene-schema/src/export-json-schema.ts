// Build step: writes json-schema/scene.v<N>.schema.json next to the package.
import { mkdirSync, writeFileSync } from "node:fs";
import { sceneJsonSchema } from "./json-schema.js";
import { SCHEMA_VERSION } from "./schema.js";

const outDir = new URL("../json-schema/", import.meta.url);
mkdirSync(outDir, { recursive: true });
const outFile = new URL(`scene.v${SCHEMA_VERSION}.schema.json`, outDir);
writeFileSync(outFile, `${JSON.stringify(sceneJsonSchema(), null, 2)}\n`);
console.log(`scene-schema: wrote ${outFile.pathname}`);
