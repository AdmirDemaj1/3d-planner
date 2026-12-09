import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { HomesModule } from "../homes/homes.module.js";
import { OwnItemsModule } from "../own-items/own-items.module.js";
import { AiJobQueue, BullAiJobQueue } from "./ai-job-queue.js";
import { AiJobsController } from "./ai-jobs.controller.js";
import { AiJobsGateway } from "./ai-jobs.gateway.js";
import { AiJobEvents, AiJobsService } from "./ai-jobs.service.js";
import { HttpVisionClient, VisionClient } from "./vision-client.js";
import { AiDesignService } from "./ai-design.service.js";
import { AiChatService } from "./ai-chat.service.js";
import { DesignerClient, HttpDesignerClient } from "./designer-client.js";

@Module({
  imports: [HomesModule, AuthModule, OwnItemsModule],
  controllers: [AiJobsController],
  providers: [
    AiJobsService,
    AiJobEvents,
    AiJobsGateway,
    { provide: AiJobQueue, useClass: BullAiJobQueue },
    { provide: VisionClient, useClass: HttpVisionClient },
    { provide: DesignerClient, useClass: HttpDesignerClient },
    AiDesignService,
    AiChatService,
  ],
})
export class AiJobsModule {}
