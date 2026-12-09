import { Module } from "@nestjs/common";
import { AssetJobs, BullAssetJobs } from "../queue/asset-jobs.js";
import { AdminCatalogController, CatalogController } from "./catalog.controller.js";
import { DemoCatalogSeeder } from "./demo-catalog.seeder.js";
import { CatalogService } from "./catalog.service.js";

@Module({
  controllers: [CatalogController, AdminCatalogController],
  providers: [CatalogService, DemoCatalogSeeder, { provide: AssetJobs, useClass: BullAssetJobs }],
  exports: [CatalogService],
})
export class CatalogModule {}
