import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor, FilesInterceptor } from "@nestjs/platform-express";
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
import {
  AcceptDesignDto,
  AcceptPlanDto,
  AcceptRoomDto,
  AcceptedDesignDto,
  AiJobDto,
  ChatMessageDto,
  CreateDesignJobDto,
} from "./ai-jobs.dto.js";
import {
  AiJobsService,
  MAX_PHOTO_BYTES,
  MAX_PLAN_BYTES,
  MAX_ROOM_PHOTOS,
} from "./ai-jobs.service.js";

const planUpload = FileInterceptor("file", {
  limits: { fileSize: MAX_PLAN_BYTES, files: 1, fields: 5 },
});

const roomUpload = FilesInterceptor("photos", MAX_ROOM_PHOTOS, {
  limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_ROOM_PHOTOS, fields: 5 },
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

  @Post("room-photos")
  @HttpCode(202)
  @UseInterceptors(roomUpload)
  @ApiOperation({
    summary: "Upload 1–6 photos of one room (one per wall, turning clockwise) to analyse",
    operationId: "createRoomPhotos",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["photos"],
      properties: { photos: { type: "array", items: { type: "string", format: "binary" } } },
    },
  })
  @ApiAcceptedResponse({ type: AiJobDto })
  @ApiTooManyRequestsResponse({ description: "Per-user hourly AI job limit reached" })
  createRoom(
    @CurrentUser() user: AuthUser,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<AiJobDto> {
    return this.jobs.createRoomPhotos(user.id, files);
  }

  @Post("design")
  @HttpCode(202)
  @ApiOperation({
    summary: "Start the AI designer for one room: 3 proposals within the budget",
    operationId: "createDesignJob",
  })
  @ApiAcceptedResponse({ type: AiJobDto })
  @ApiTooManyRequestsResponse({ description: "Per-user hourly AI job limit reached" })
  createDesign(@CurrentUser() user: AuthUser, @Body() dto: CreateDesignJobDto): Promise<AiJobDto> {
    return this.jobs.createDesign(user.id, dto);
  }

  @Post("chat")
  @HttpCode(202)
  @ApiOperation({
    summary: "Send a planner chat message; the reply streams on /v1/ws, changes come as a diff",
    operationId: "createChatMessage",
  })
  @ApiAcceptedResponse({ type: AiJobDto })
  @ApiTooManyRequestsResponse({ description: "Per-user hourly chat limit reached" })
  createChat(@CurrentUser() user: AuthUser, @Body() dto: ChatMessageDto): Promise<AiJobDto> {
    return this.jobs.createChat(user.id, dto);
  }

  @Post(":id/accept-design")
  @ApiOperation({
    summary: "Add the chosen AI proposal to the design (the others are removed)",
    operationId: "acceptDesignProposal",
  })
  @ApiCreatedResponse({ type: AcceptedDesignDto })
  acceptDesign(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AcceptDesignDto,
  ): Promise<AcceptedDesignDto> {
    return this.jobs.acceptDesign(user.id, id, dto);
  }

  @Get(":id/photos/:index")
  @ApiOperation({
    summary: "A processed room photo (the pixels corner taps refer to)",
    operationId: "getAiJobPhoto",
  })
  @ApiProduces("image/jpeg")
  async photo(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("index", ParseIntPipe) index: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.jobs.photo(user.id, id, index);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body, {
      type: file.contentType,
      ...(file.contentLength !== undefined ? { length: file.contentLength } : {}),
    });
  }

  @Post(":id/accept-room")
  @ApiOperation({
    summary: "Create a home from room photos: corner taps and one real measurement",
    operationId: "acceptRoomPhotos",
  })
  @ApiCreatedResponse({ type: HomeDto })
  acceptRoom(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: AcceptRoomDto,
  ): Promise<HomeDto> {
    return this.jobs.acceptRoom(user.id, id, dto);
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
