import { Module } from "@nestjs/common";
import {
  AdminSamplesController,
  DesignsController,
  HomesController,
  SamplesController,
  SharedDesignsController,
} from "./homes.controller.js";
import { HomesService } from "./homes.service.js";

@Module({
  controllers: [
    SamplesController,
    AdminSamplesController,
    HomesController,
    DesignsController,
    SharedDesignsController,
  ],
  providers: [HomesService],
  exports: [HomesService],
})
export class HomesModule {}
