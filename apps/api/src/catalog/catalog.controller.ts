import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from "@nestjs/swagger";
import { MAX_SOURCE_BYTES } from "@homecraft/jobs";
import type { Response } from "express";
import { CurrentUser, Public, Roles } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { ErrorResponse } from "../common/error-response.js";
import type { StoredObject } from "../storage/storage.service.js";
import { MAX_IMAGE_BYTES } from "../storage/file-type.js";
import { SearchService } from "../search/search.service.js";
import { CatalogService } from "./catalog.service.js";
import {
  AssetDto,
  CategoryDto,
  CreateCategoryDto,
  CreateProductDto,
  CreateVariantDto,
  ListProductsQueryDto,
  ProductDto,
  ProductListDto,
  ReindexResultDto,
  ReorderCategoriesDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateVariantDto,
} from "./dto/catalog.dto.js";

function stream(res: Response, file: StoredObject, cache: string): StreamableFile {
  res.setHeader("Cache-Control", cache);
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Models and images are fetched cross-origin by the web app and the three.js loader.
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  return new StreamableFile(file.body, {
    type: file.contentType,
    ...(file.contentLength !== undefined ? { length: file.contentLength } : {}),
  });
}

@ApiTags("catalog")
@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get("categories")
  @ApiOperation({
    summary: "All categories with names (en/ar) and placement rules",
    operationId: "listCategories",
  })
  @ApiOkResponse({ type: CategoryDto, isArray: true })
  categories(): Promise<CategoryDto[]> {
    return this.catalog.categories();
  }

  @Get("assets/:id/lod/:level.glb")
  @ApiOperation({ summary: "Optimised 3D model (LOD0 = full detail)", operationId: "getAssetLod" })
  @ApiProduces("model/gltf-binary")
  @ApiOkResponse({ schema: { type: "string", format: "binary" } })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async lod(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("level", ParseIntPipe) level: number,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    // Each asset id is immutable: a new upload creates a new asset.
    return stream(res, await this.catalog.lod(id, level), "public, max-age=31536000, immutable");
  }

  @Get("media/:id")
  @ApiOperation({ summary: "Product image", operationId: "getMedia" })
  @ApiProduces("image/png", "image/jpeg", "image/webp")
  @ApiOkResponse({ schema: { type: "string", format: "binary" } })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async media(
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return stream(res, await this.catalog.media(id), "public, max-age=31536000, immutable");
  }
}

const modelUpload = FileInterceptor("model", { limits: { fileSize: MAX_SOURCE_BYTES, files: 1 } });
const imageUpload = FileInterceptor("image", {
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 5 },
});

@ApiTags("admin catalog")
@Roles("admin")
@Controller("admin")
export class AdminCatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly search: SearchService,
  ) {}

  @Post("categories")
  @ApiOperation({ summary: "Add a category", operationId: "adminCreateCategory" })
  @ApiCreatedResponse({ type: CategoryDto })
  @ApiConflictResponse({ type: ErrorResponse, description: "Slug already exists" })
  createCategory(@Body() dto: CreateCategoryDto): Promise<CategoryDto> {
    return this.catalog.createCategory(dto);
  }

  @Patch("categories/:id")
  @ApiOperation({
    summary: "Rename a category or change its placement rule",
    operationId: "adminUpdateCategory",
  })
  @ApiOkResponse({ type: CategoryDto })
  updateCategory(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ): Promise<CategoryDto> {
    return this.catalog.updateCategory(id, dto);
  }

  @Post("categories/reorder")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Set the menu order of all categories",
    operationId: "adminReorderCategories",
  })
  @ApiOkResponse({ type: CategoryDto, isArray: true })
  reorderCategories(@Body() dto: ReorderCategoriesDto): Promise<CategoryDto[]> {
    return this.catalog.reorderCategories(dto.ids);
  }

  @Delete("categories/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete an empty category", operationId: "adminDeleteCategory" })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponse })
  async deleteCategory(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.catalog.deleteCategory(id);
  }

  @Post("search/reindex")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Rebuild the product search index from the database",
    operationId: "adminReindexSearch",
  })
  @ApiOkResponse({ type: ReindexResultDto })
  async reindex(): Promise<ReindexResultDto> {
    return { documents: await this.search.reindexAll() };
  }

  @Get("products")
  @ApiOperation({ summary: "Products (newest changes first)", operationId: "adminListProducts" })
  @ApiOkResponse({ type: ProductListDto })
  list(@Query() query: ListProductsQueryDto): Promise<ProductListDto> {
    return this.catalog.listProducts(query);
  }

  @Post("products")
  @ApiOperation({
    summary: "Create a product (draft) for the house vendor",
    operationId: "adminCreateProduct",
  })
  @ApiCreatedResponse({ type: ProductDto })
  create(@Body() dto: CreateProductDto): Promise<ProductDto> {
    return this.catalog.createProduct(dto);
  }

  @Get("products/:id")
  @ApiOperation({
    summary: "Product with variants, 3D assets and media",
    operationId: "adminGetProduct",
  })
  @ApiOkResponse({ type: ProductDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@Param("id", ParseUUIDPipe) id: string): Promise<ProductDto> {
    return this.catalog.getProduct(id);
  }

  @Patch("products/:id")
  @ApiOperation({
    summary: "Update a product or change its status",
    operationId: "adminUpdateProduct",
  })
  @ApiOkResponse({ type: ProductDto })
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
  ): Promise<ProductDto> {
    return this.catalog.updateProduct(id, dto);
  }

  @Post("products/:id/variants")
  @ApiOperation({
    summary: "Add a variant (W × D × H mm required)",
    operationId: "adminCreateVariant",
  })
  @ApiCreatedResponse({ type: ProductDto })
  @ApiConflictResponse({ type: ErrorResponse, description: "SKU already exists" })
  createVariant(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateVariantDto,
  ): Promise<ProductDto> {
    return this.catalog.createVariant(id, dto);
  }

  @Patch("variants/:id")
  @ApiOperation({
    summary: "Update a variant. Changing W/D/H re-checks its model against the new size.",
    operationId: "adminUpdateVariant",
  })
  @ApiOkResponse({ type: ProductDto })
  updateVariant(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateVariantDto,
  ): Promise<ProductDto> {
    return this.catalog.updateVariant(id, dto, user.id);
  }

  @Delete("variants/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a variant", operationId: "adminDeleteVariant" })
  @ApiNoContentResponse()
  async deleteVariant(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.catalog.deleteVariant(id);
  }

  @Post("variants/:id/model")
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(modelUpload)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["model"],
      properties: {
        model: { type: "string", format: "binary", description: "Single .glb file, max 100 MB" },
      },
    },
  })
  @ApiOperation({
    summary:
      "Upload a 3D model; it is validated, scale-checked (±2%) and optimised in the background",
    operationId: "adminUploadModel",
  })
  @ApiAcceptedResponse({ type: AssetDto })
  uploadModel(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<AssetDto> {
    if (!file) throw new BadRequestException("The model file is required");
    return this.catalog.uploadModel(id, file.buffer, user.id);
  }

  @Get("assets/:id")
  @ApiOperation({
    summary: "Processing status and report of an uploaded model",
    operationId: "adminGetAsset",
  })
  @ApiOkResponse({ type: AssetDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  asset(@Param("id", ParseUUIDPipe) id: string): Promise<AssetDto> {
    return this.catalog.getAsset(id);
  }

  @Post("products/:id/media")
  @UseInterceptors(imageUpload)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["image"],
      properties: {
        image: { type: "string", format: "binary", description: "PNG, JPEG or WebP, max 10 MB" },
        altEn: { type: "string" },
        altAr: { type: "string" },
      },
    },
  })
  @ApiOperation({ summary: "Add a product image", operationId: "adminAddMedia" })
  @ApiCreatedResponse({ type: ProductDto })
  addMedia(
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { altEn?: string; altAr?: string },
  ): Promise<ProductDto> {
    if (!file) throw new BadRequestException("The image file is required");
    const alt = {
      ...(typeof body.altEn === "string" ? { altEn: body.altEn.slice(0, 200) } : {}),
      ...(typeof body.altAr === "string" ? { altAr: body.altAr.slice(0, 200) } : {}),
    };
    return this.catalog.addMedia(id, file.buffer, alt);
  }

  @Delete("media/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Delete a product image", operationId: "adminDeleteMedia" })
  @ApiNoContentResponse()
  async deleteMedia(@Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.catalog.deleteMedia(id);
  }
}
