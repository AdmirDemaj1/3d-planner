import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { SentryModule } from "@sentry/nestjs/setup";
import { AiModule } from "./ai/ai.module.js";
import { AiJobsModule } from "./ai-jobs/ai-jobs.module.js";
import { OwnItemsModule } from "./own-items/own-items.module.js";
import { FavouritesModule } from "./favourites/favourites.module.js";
import { RecommendationsModule } from "./recommendations/recommendations.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { CartModule } from "./cart/cart.module.js";
import { CatalogModule } from "./catalog/catalog.module.js";
import { validateEnv } from "./config/env.js";
import { HealthModule } from "./health/health.module.js";
import { HomesModule } from "./homes/homes.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { OrdersModule } from "./orders/orders.module.js";
import { PrismaModule } from "./prisma/prisma.module.js";
import { SearchModule } from "./search/search.module.js";
import { SettingsModule } from "./settings/platform-settings.service.js";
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
    SettingsModule,
    AiModule,
    HealthModule,
    AuthModule,
    UsersModule,
    VendorsModule,
    CatalogModule,
    StorefrontModule,
    CartModule,
    OrdersModule,
    HomesModule,
    AiJobsModule,
    OwnItemsModule,
    RecommendationsModule,
    FavouritesModule,
  ],
})
export class AppModule {}
