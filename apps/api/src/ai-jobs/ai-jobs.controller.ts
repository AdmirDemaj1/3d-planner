import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from "@nestjs/swagger";
import type { Response } from "express";
import { Authenticated, CurrentUser } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { HomeDto } from "../homes/homes.dto.js";
import { AcceptPlanDto, AiJobDto } from "./ai-jobs.dto.js";
import { AiJobsService, MAX_PLAN_BYTES } from "./ai-jobs.service.js";

const planUpload = FileInterceptor("file", {
  limits: { fileSize: MAX_PLAN_BYTES, files: 1, fields: 5 },
});

/**
 * AI jobs (Sprint 8). Long-running work is a job: create it, then follow progress on the
 * WebSocket at /v1/ws (or poll GET /v1/ai-jobs/{id}). Results are proposals the user confirms.
 */
@ApiTags("ai jobs")
@Authenticated()
@Controller("ai-jobs")
export class AiJobsController {
  constructor(private readonly jobs: AiJobsService) {}

  @Post("plan-recognition")
  @HttpCode(202)
  @UseInterceptors(planUpload)
  @ApiOperation({
    summary: "Upload a floor plan (PNG, JPEG or PDF, ≤ 20 MB) to recognise",
    operationId: "createPlanRecognition",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["file"],
      properties: { file: { type: "string", format: "binary" } },
    },
  })
  @ApiAcceptedResponse({ type: AiJobDto })
  @ApiTooManyRequestsResponse({ description: "Per-user hourly AI job limit reached" })
  create(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<AiJobDto> {
    return this.jobs.createPlanRecognition(user.id, file);
  }

  @Get(":id")
  @ApiOperation({ summary: "Job status, progress and result", operationId: "getAiJob" })
  @ApiOkResponse({ type: AiJobDto })
  get(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string): Promise<AiJobDto> {
    return this.jobs.get(user.id, id);
  }

  @Get(":id/image")
  @ApiOperation({
    summary: "The processed plan image the result's pixel coordinates refer to",
    operationId: "getAiJobImage",
  })
  @ApiProduces("image/png")
  async image(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.jobs.image(user.id, id);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body, {
      type: file.contentType,
      ...(file.contentLength !== undefined ? { length: file.contentLength } : {}),
    });
  }

  @Post(":id/accept")
  @ApiOperation({
    summary: "Create a home from a calibrated plan recognition",
    operationId: "acceptPlanRecognition",
  })
  @ApiCreatedResponse({ type: HomeDto })
  accept(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AcceptPlanDto,
  ): Promise<HomeDto> {
    return this.jobs.acceptPlan(user.id, id, dto);
  }
}
