import "./instrument.js";
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SwaggerModule } from "@nestjs/swagger";
import { buildOpenApiDocument, createApp } from "./bootstrap.js";
import type { Env } from "./config/env.js";

async function main(): Promise<void> {
  const app = await createApp();
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  if (config.get("NODE_ENV", { infer: true }) !== "production") {
    SwaggerModule.setup("docs", app, buildOpenApiDocument(app));
  }

  const port = config.get("PORT", { infer: true });
  await app.listen(port, "0.0.0.0");
  Logger.log(`API listening on http://localhost:${port} (docs at /docs)`, "Bootstrap");
}

void main();
