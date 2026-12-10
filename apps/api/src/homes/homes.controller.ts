import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { Authenticated, CurrentUser, Public, Roles } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { ErrorResponse } from "../common/error-response.js";
import {
  BomDto,
  CreateHomeDto,
  CreateSampleDto,
  DesignDto,
  DesignSummaryDto,
  DesignVersionDetailDto,
  DesignVersionDto,
  HomeDto,
  RestoreVersionDto,
  SampleSummaryDto,
  SaveResultDto,
  SaveSampleSceneDto,
  SaveSceneDto,
  ShareDto,
  SharedDesignDto,
  UpdateNameDto,
  UpdateSampleDto,
} from "./homes.dto.js";
import { HomesService } from "./homes.service.js";

@ApiTags("planner: samples")
@Public()
@Controller("samples")
export class SamplesController {
  constructor(private readonly homes: HomesService) {}

  @Get()
  @Header("Cache-Control", "public, max-age=60, stale-while-revalidate=300")
  @ApiOperation({ summary: "Sample home plans to start from", operationId: "listSamples" })
  @ApiOkResponse({ type: SampleSummaryDto, isArray: true })
  list(): Promise<SampleSummaryDto[]> {
    return this.homes.samples();
  }

  @Get(":slug")
  @Header("Cache-Control", "public, max-age=60, stale-while-revalidate=300")
  @ApiOperation({ summary: "One sample plan", operationId: "getSample" })
  @ApiOkResponse({ type: SampleSummaryDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@Param("slug") slug: string): Promise<SampleSummaryDto> {
    return this.homes.sample(slug);
  }
}

@ApiTags("admin: samples")
@Roles("admin")
@Controller("admin/samples")
export class AdminSamplesController {
  constructor(private readonly homes: HomesService) {}

  @Get()
  @ApiOperation({
    summary: "All sample plans, including unpublished",
    operationId: "adminListSamples",
  })
  @ApiOkResponse({ type: SampleSummaryDto, isArray: true })
  list(): Promise<SampleSummaryDto[]> {
    return this.homes.samples(true);
  }

  @Get(":slug")
  @ApiOperation({ summary: "A sample plan (including unpublished)", operationId: "adminGetSample" })
  @ApiOkResponse({ type: SampleSummaryDto })
  get(@Param("slug") slug: string): Promise<SampleSummaryDto> {
    return this.homes.sample(slug, true);
  }

  @Post()
  @ApiOperation({
    summary: "Create an empty (unpublished) sample plan",
    operationId: "adminCreateSample",
  })
  @ApiCreatedResponse({ type: SampleSummaryDto })
  @ApiConflictResponse({ type: ErrorResponse })
  create(@Body() dto: CreateSampleDto): Promise<SampleSummaryDto> {
    return this.homes.createSample(dto);
  }

  @Patch(":id")
  @ApiOperation({
    summary: "Rename, retype, publish or reorder a sample",
    operationId: "adminUpdateSample",
  })
  @ApiOkResponse({ type: SampleSummaryDto })
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateSampleDto,
  ): Promise<SampleSummaryDto> {
    return this.homes.updateSample(id, dto);
  }

  @Put(":id/scene")
  @ApiOperation({
    summary: "Save a sample's plan (validated)",
    operationId: "adminSaveSampleScene",
  })
  @ApiOkResponse({ type: SaveResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "SCENE_INVALID" })
  saveScene(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveSampleSceneDto,
  ): Promise<SaveResultDto> {
    return this.homes.saveSampleScene(id, dto.scene);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Delete a sample (homes copied from it keep their plan)",
    operationId: "adminDeleteSample",
  })
  @ApiNoContentResponse()
  async delete(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.homes.deleteSample(id);
  }
}

@ApiTags("planner: homes")
@Authenticated()
@Controller("homes")
export class HomesController {
  constructor(private readonly homes: HomesService) {}

  @Get()
  @ApiOperation({ summary: "My homes, most recently edited first", operationId: "listHomes" })
  @ApiOkResponse({ type: HomeDto, isArray: true })
  list(@CurrentUser() user: AuthUser): Promise<HomeDto[]> {
    return this.homes.listHomes(user.id);
  }

  @Post()
  @ApiOperation({
    summary: "Create a home from a sample plan or a blank plan",
    operationId: "createHome",
  })
  @ApiCreatedResponse({ type: HomeDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: "Unknown sample" })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateHomeDto): Promise<HomeDto> {
    return this.homes.createHome(user.id, dto);
  }

  @Get(":id")
  @ApiOperation({ summary: "One of my homes", operationId: "getHome" })
  @ApiOkResponse({ type: HomeDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string): Promise<HomeDto> {
    return this.homes.getHome(user.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Rename a home", operationId: "renameHome" })
  @ApiOkResponse({ type: HomeDto })
  rename(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateNameDto,
  ): Promise<HomeDto> {
    return this.homes.renameHome(user.id, id, dto.name);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a home and its designs", operationId: "deleteHome" })
  @ApiNoContentResponse()
  async delete(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.homes.deleteHome(user.id, id);
  }
}

@ApiTags("planner: designs")
@Authenticated()
@Controller("designs")
export class DesignsController {
  constructor(private readonly homes: HomesService) {}

  @Get(":id")
  @ApiOperation({ summary: "A design with its scene JSON", operationId: "getDesign" })
  @ApiOkResponse({ type: DesignDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string): Promise<DesignDto> {
    return this.homes.getDesign(user.id, id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Rename a design", operationId: "renameDesign" })
  @ApiOkResponse({ type: DesignDto })
  rename(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateNameDto,
  ): Promise<DesignDto> {
    return this.homes.renameDesign(user.id, id, dto.name);
  }

  @Get(":id/bom")
  @ApiOperation({
    summary: "Bill of materials with live prices and stock",
    operationId: "designBom",
  })
  @ApiOkResponse({ type: BomDto })
  bom(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string): Promise<BomDto> {
    return this.homes.bom(user.id, id);
  }

  @Post(":id/share")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Turn on a read-only share link", operationId: "shareDesign" })
  @ApiOkResponse({ type: ShareDto })
  share(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string): Promise<ShareDto> {
    return this.homes.share(user.id, id);
  }

  @Delete(":id/share")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Turn off the share link", operationId: "unshareDesign" })
  @ApiNoContentResponse()
  async unshare(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.homes.unshare(user.id, id);
  }

  @Put(":id/scene")
  @ApiOperation({
    summary: "Save the scene (autosave). Fails with 409 REVISION_CONFLICT if edited elsewhere.",
    operationId: "saveDesignScene",
  })
  @ApiOkResponse({ type: SaveResultDto })
  @ApiBadRequestResponse({ type: ErrorResponse, description: "SCENE_INVALID" })
  @ApiConflictResponse({ type: ErrorResponse, description: "REVISION_CONFLICT" })
  save(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SaveSceneDto,
  ): Promise<SaveResultDto> {
    return this.homes.saveScene(user.id, id, dto.scene, dto.baseRevision);
  }

  @Get(":id/versions")
  @ApiOperation({
    summary: "Design history: snapshots, newest first (autosaves within 5 minutes merge)",
    operationId: "listDesignVersions",
  })
  @ApiOkResponse({ type: DesignVersionDto, isArray: true })
  versions(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<DesignVersionDto[]> {
    return this.homes.versions(user.id, id);
  }

  @Get(":id/versions/:versionId")
  @ApiOperation({
    summary: "One snapshot with its scene (preview)",
    operationId: "getDesignVersion",
  })
  @ApiOkResponse({ type: DesignVersionDetailDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  version(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
  ): Promise<DesignVersionDetailDto> {
    return this.homes.version(user.id, id, versionId);
  }

  @Post(":id/versions/:versionId/restore")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Restore a snapshot as the new revision (the current state is kept in the history)",
    operationId: "restoreDesignVersion",
  })
  @ApiOkResponse({ type: SaveResultDto })
  @ApiConflictResponse({ type: ErrorResponse, description: "REVISION_CONFLICT" })
  restore(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
    @Body() dto: RestoreVersionDto,
  ): Promise<SaveResultDto> {
    return this.homes.restore(user.id, id, versionId, dto.baseRevision);
  }

  @Post(":id/duplicate")
  @ApiOperation({ summary: "Copy a design within its home", operationId: "duplicateDesign" })
  @ApiCreatedResponse({ type: DesignSummaryDto })
  duplicate(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<DesignSummaryDto> {
    return this.homes.duplicate(user.id, id);
  }
}

/** Copying a shared design needs a signed-in shopper (the copy is theirs). */
@ApiTags("planner: shared designs")
@Authenticated()
@Controller("shared")
export class SharedCopyController {
  constructor(private readonly homes: HomesService) {}

  @Post(":token/copy")
  @ApiOperation({
    summary: "Duplicate a shared design into a new home of the signed-in shopper",
    operationId: "copySharedDesign",
  })
  @ApiCreatedResponse({ type: HomeDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  copy(@CurrentUser() user: AuthUser, @Param("token") token: string): Promise<HomeDto> {
    return this.homes.copyShared(user.id, /^[A-Za-z0-9_-]{10,64}$/.test(token) ? token : "");
  }
}

@ApiTags("planner: shared designs")
@Public()
@Controller("shared")
export class SharedDesignsController {
  constructor(private readonly homes: HomesService) {}

  @Get(":token")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({
    summary: "A shared design, read-only (no sign-in needed)",
    operationId: "getSharedDesign",
  })
  @ApiOkResponse({ type: SharedDesignDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@Param("token") token: string): Promise<SharedDesignDto> {
    return this.homes.shared(/^[A-Za-z0-9_-]{10,64}$/.test(token) ? token : "");
  }
}
