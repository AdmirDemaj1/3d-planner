import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { SentryModule } from "@sentry/nestjs/setup";
import { AiModule } from "./ai/ai.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { CatalogModule } from "./catalog/catalog.module.js";
import { validateEnv } from "./config/env.js";
import { HealthModule } from "./health/health.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { SearchModule } from "./search/search.module.js";
import { StorageModule } from "./storage/storage.module.js";
import { StorefrontModule } from "./storefront/storefront.module.js";
import { UsersModule } from "./users/users.module.js";
import { VendorsModule } from "./vendors/vendors.module.js";

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // apps/api/.env first, then the repo-root .env shared with docker compose.
      envFilePath: [".env", "../../.env"],
      validate: validateEnv,
    }),
    PrismaModule,
    AuditModule,
    NotificationsModule,
    StorageModule,
    SearchModule,
    AiModule,
    HealthModule,
    AuthModule,
    UsersModule,
    VendorsModule,
    CatalogModule,
    StorefrontModule,
  ],
})
export class AppModule {}
