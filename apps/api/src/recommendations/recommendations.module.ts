import { Module } from "@nestjs/common";
import { EmbeddingsService } from "./embeddings.service.js";
import { RecommendationsController } from "./recommendations.controller.js";
import { RecommendationsService } from "./recommendations.service.js";

@Module({
  controllers: [RecommendationsController],
  providers: [EmbeddingsService, RecommendationsService],
  exports: [EmbeddingsService],
})
export class RecommendationsModule {}
