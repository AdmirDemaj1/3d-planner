import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { Authenticated, CurrentUser } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { MAX_IMAGE_BYTES } from "../storage/file-type.js";
import { CreateOwnItemDto, OwnItemDto, UpdateOwnItemDto } from "./own-items.dto.js";
import { OwnItemsService } from "./own-items.service.js";

const photoUpload = FileInterceptor("photo", { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });

/** "My items": furniture the shopper already owns, private to them and never sold. */
@ApiTags("my items")
@Authenticated()
@Controller("my-items")
export class OwnItemsController {
  constructor(private readonly items: OwnItemsService) {}

  @Get()
  @ApiOperation({ summary: "My own items", operationId: "listOwnItems" })
  @ApiOkResponse({ type: OwnItemDto, isArray: true })
  list(@CurrentUser() user: AuthUser): Promise<OwnItemDto[]> {
    return this.items.list(user.id);
  }

  @Post()
  @ApiOperation({ summary: "Add one of my own items", operationId: "createOwnItem" })
  @ApiCreatedResponse({ type: OwnItemDto })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOwnItemDto): Promise<OwnItemDto> {
    return this.items.create(user.id, dto);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Edit one of my own items", operationId: "updateOwnItem" })
  @ApiOkResponse({ type: OwnItemDto })
  update(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateOwnItemDto,
  ): Promise<OwnItemDto> {
    return this.items.update(user.id, id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Delete one of my own items", operationId: "deleteOwnItem" })
  @ApiNoContentResponse()
  async remove(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.items.remove(user.id, id);
  }

  @Post(":id/photo")
  @UseInterceptors(photoUpload)
  @ApiOperation({
    summary: "Set the item's photo (PNG, JPEG or WebP)",
    operationId: "setOwnItemPhoto",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["photo"],
      properties: { photo: { type: "string", format: "binary" } },
    },
  })
  @ApiCreatedResponse({ type: OwnItemDto })
  setPhoto(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<OwnItemDto> {
    return this.items.setPhoto(user.id, id, file);
  }

  @Get(":id/photo")
  @ApiOperation({ summary: "The item's photo (owner only)", operationId: "getOwnItemPhoto" })
  @ApiProduces("image/png", "image/jpeg", "image/webp")
  async photo(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.items.photo(user.id, id);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body, {
      type: file.contentType,
      ...(file.contentLength !== undefined ? { length: file.contentLength } : {}),
    });
  }
}
