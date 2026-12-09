import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { Authenticated, CurrentUser, Public } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { CompleteLookDto, FitsHereDto, LookGroupDto, RecItemDto } from "./recommendations.dto.js";
import { RecommendationsService } from "./recommendations.service.js";

const id = (v: string | undefined) =>
  v && /^[0-9a-f-]{36}$/i.test(v) ? v : "00000000-0000-0000-0000-000000000000";

@ApiTags("recommendations")
@Controller("recommendations")
export class RecommendationsController {
  constructor(private readonly recs: RecommendationsService) {}

  @Get("similar")
  @Public()
  @ApiOperation({ summary: "Products like this one (in stock)", operationId: "similarProducts" })
  @ApiQuery({ name: "variantId" })
  @ApiOkResponse({ type: RecItemDto, isArray: true })
  similar(@Query("variantId") variantId?: string): Promise<RecItemDto[]> {
    return this.recs.similar(id(variantId));
  }

  @Get("cheaper")
  @Public()
  @ApiOperation({
    summary: "Cheaper alternatives of the same kind",
    operationId: "cheaperAlternatives",
  })
  @ApiQuery({ name: "variantId" })
  @ApiOkResponse({ type: RecItemDto, isArray: true })
  cheaper(@Query("variantId") variantId?: string): Promise<RecItemDto[]> {
    return this.recs.cheaper(id(variantId));
  }

  @Post("complete-the-look")
  @Authenticated()
  @HttpCode(200)
  @ApiOperation({
    summary: "What the room is missing, matched to its style",
    operationId: "completeTheLook",
  })
  @ApiOkResponse({ type: LookGroupDto, isArray: true })
  completeTheLook(
    @CurrentUser() user: AuthUser,
    @Body() dto: CompleteLookDto,
  ): Promise<LookGroupDto[]> {
    return this.recs.completeTheLook(user.id, dto.designId, dto.roomId);
  }

  @Post("fits-here")
  @Authenticated()
  @HttpCode(200)
  @ApiOperation({
    summary: "Products that fit a free area of the plan (fit rules checked)",
    operationId: "fitsHere",
  })
  @ApiOkResponse({ type: RecItemDto, isArray: true })
  fitsHere(@CurrentUser() user: AuthUser, @Body() dto: FitsHereDto): Promise<RecItemDto[]> {
    return this.recs.fitsHere(user.id, dto.designId, dto.area, dto.kind);
  }
}
