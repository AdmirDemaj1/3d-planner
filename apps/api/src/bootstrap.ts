import { type INestApplication, RequestMethod } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module.js";
import { ErrorResponse } from "./common/error-response.js";
import { HttpExceptionFilter } from "./common/http-exception.filter.js";
import { requestIdMiddleware } from "./common/request-id.js";
import { createValidationPipe } from "./common/validation.js";
import type { Env } from "./config/env.js";

/** Applies the global configuration shared by main.ts, the OpenAPI generator and e2e tests. */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  app.use(requestIdMiddleware);
  // Scene JSON for large homes exceeds the 100 kB default; 2 MB is ample and still bounded.
  (app as NestExpressApplication).useBodyParser("json", { limit: "2mb" });
  app.use(cookieParser());
  app.enableCors({
    origin: config.get("WEB_ORIGIN", { infer: true }).split(","),
    credentials: true,
  });
  // Business routes live under /v1/...; health stays unversioned for load balancers.
  app.setGlobalPrefix("v1", {
    exclude: [
      { path: "health", method: RequestMethod.GET },
      { path: "health/ready", method: RequestMethod.GET },
    ],
  });
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
}

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  configureApp(app);
  return app;
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle("HomeCraft API")
    .setDescription("HomeCraft marketplace API. All lengths are integer millimetres.")
    .setVersion("1")
    .addBearerAuth()
    .addCookieAuth("hc_rt")
    .build();
  return SwaggerModule.createDocument(app, config, { extraModels: [ErrorResponse] });
}
