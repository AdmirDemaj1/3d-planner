import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
} from "@nestjs/common";
import {
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { Authenticated, CurrentUser } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { ErrorResponse } from "../common/error-response.js";
import { ProductCardDto } from "../storefront/storefront.dto.js";
import { FavouritesService } from "./favourites.service.js";

@ApiTags("favourites")
@Authenticated()
@Controller("favourites")
export class FavouritesController {
  constructor(private readonly favourites: FavouritesService) {}

  @Get()
  @ApiOperation({ summary: "Saved products, newest first", operationId: "listFavourites" })
  @ApiOkResponse({ type: ProductCardDto, isArray: true })
  list(@CurrentUser() user: AuthUser): Promise<ProductCardDto[]> {
    return this.favourites.list(user.id);
  }

  @Get("ids")
  @ApiOperation({ summary: "Ids of the saved products", operationId: "favouriteIds" })
  @ApiOkResponse({ type: String, isArray: true })
  ids(@CurrentUser() user: AuthUser): Promise<string[]> {
    return this.favourites.ids(user.id);
  }

  @Put(":productId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Save a product", operationId: "addFavourite" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async add(
    @CurrentUser() user: AuthUser,
    @Param("productId", ParseUUIDPipe) productId: string,
  ): Promise<void> {
    await this.favourites.add(user.id, productId);
  }

  @Delete(":productId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Remove a saved product", operationId: "removeFavourite" })
  @ApiNoContentResponse()
  async remove(
    @CurrentUser() user: AuthUser,
    @Param("productId", ParseUUIDPipe) productId: string,
  ): Promise<void> {
    await this.favourites.remove(user.id, productId);
  }
}
