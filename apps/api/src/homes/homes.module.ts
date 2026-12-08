import { Module } from "@nestjs/common";
import {
  AdminSamplesController,
  DesignsController,
  HomesController,
  SamplesController,
} from "./homes.controller.js";
import { HomesService } from "./homes.service.js";

@Module({
  controllers: [SamplesController, AdminSamplesController, HomesController, DesignsController],
  providers: [HomesService],
})
export class HomesModule {}
