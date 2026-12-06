// Writes the OpenAPI document to packages/api-client/openapi.json without starting a server.
// Run with `pnpm openapi` from the repo root (builds first, then regenerates the client).
import "./placeholder-env.js";
import "reflect-metadata";
import { writeFileSync } from "node:fs";
import { buildOpenApiDocument, createApp } from "../bootstrap.js";

const app = await createApp();
const document = buildOpenApiDocument(app);
const out = new URL("../../../../packages/api-client/openapi.json", import.meta.url);
writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
await app.close();
console.log(`OpenAPI written to ${out.pathname}`);
