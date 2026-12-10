import { Module } from "@nestjs/common";
import {
  AdminSamplesController,
  DesignsController,
  HomesController,
  SamplesController,
  SharedCopyController,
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
    SharedCopyController,
  ],
  providers: [HomesService],
  exports: [HomesService],
})
export class HomesModule {}
