import { Module } from "@nestjs/common";
import { OwnItemsController } from "./own-items.controller.js";
import { OwnItemsService } from "./own-items.service.js";

@Module({
  controllers: [OwnItemsController],
  providers: [OwnItemsService],
  exports: [OwnItemsService],
})
export class OwnItemsModule {}
