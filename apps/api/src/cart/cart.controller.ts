import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import type { CookieOptions, Request, Response } from "express";
import { Public } from "../auth/decorators.js";
import { ErrorResponse } from "../common/error-response.js";
import { TrustedOriginGuard } from "../common/trusted-origin.guard.js";
import type { Env } from "../config/env.js";
import {
  AddCartItemDto,
  BulkAddDto,
  BulkAddResultDto,
  CartDto,
  SetQuantityDto,
} from "./cart.dto.js";
import { type CartOwner, type CartResult, CartService } from "./cart.service.js";

export const CART_COOKIE = "hc_cart";
const CART_COOKIE_DAYS = 60;

/** Who owns the cart for this request: the signed-in user and/or the guest cookie. */
export function cartOwner(req: Request): CartOwner {
  const token = (req.cookies as Record<string, unknown> | undefined)?.[CART_COOKIE];
  return {
    userId: req.user?.id,
    guestToken: typeof token === "string" && token.length > 0 ? token : undefined,
  };
}

/** Applies the guest-cookie changes of a cart operation (new cart, or merged into the user's). */
export function applyCartCookie<T>(res: Response, result: CartResult<T>, secure: boolean): T {
  // Path /v1 so checkout (/v1/checkout) sees the guest cart too.
  const options: CookieOptions = { httpOnly: true, secure, sameSite: "lax", path: "/v1" };
  if (result.newGuestToken) {
    res.cookie(CART_COOKIE, result.newGuestToken, {
      ...options,
      maxAge: CART_COOKIE_DAYS * 86_400_000,
    });
  }
  if (result.clearGuestToken) res.clearCookie(CART_COOKIE, options);
  res.setHeader("Cache-Control", "no-store");
  return result.value;
}

/**
 * The cart works for guests (httpOnly cookie) and signed-in users (bearer token). When a signed-in
 * request still carries the guest cookie, the guest cart is merged into the user's and the cookie
 * is cleared — so signing in never loses what a shopper picked.
 */
@ApiTags("cart")
@Public()
@ApiCookieAuth(CART_COOKIE)
@UseGuards(TrustedOriginGuard)
@Controller("cart")
export class CartController {
  private readonly secure: boolean;

  constructor(
    config: ConfigService<Env, true>,
    private readonly cart: CartService,
  ) {
    this.secure = ["staging", "production"].includes(config.get("NODE_ENV", { infer: true }));
  }

  private respond<T>(res: Response, result: CartResult<T>): T {
    return applyCartCookie(res, result, this.secure);
  }

  @Get()
  @ApiOperation({
    summary: "The current cart with live prices, stock and totals",
    operationId: "getCart",
  })
  @ApiOkResponse({ type: CartDto })
  async get(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CartDto> {
    return this.respond(res, await this.cart.get(cartOwner(req)));
  }

  @Post("items")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Add a variant (adds to the quantity if already in the cart)",
    operationId: "addToCart",
  })
  @ApiOkResponse({ type: CartDto })
  @ApiConflictResponse({ type: ErrorResponse, description: "OUT_OF_STOCK" })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async add(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: AddCartItemDto,
  ): Promise<CartDto> {
    return this.respond(res, await this.cart.add(cartOwner(req), dto.variantId, dto.quantity));
  }

  @Post("items/bulk")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Add many items at once (e.g. a whole room design)",
    operationId: "addManyToCart",
  })
  @ApiOkResponse({ type: BulkAddResultDto })
  async addMany(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: BulkAddDto,
  ): Promise<BulkAddResultDto> {
    return this.respond(res, await this.cart.addMany(cartOwner(req), dto.items));
  }

  @Patch("items/:variantId")
  @ApiOperation({
    summary: "Change a line's quantity (0 removes it)",
    operationId: "setCartQuantity",
  })
  @ApiOkResponse({ type: CartDto })
  @ApiConflictResponse({ type: ErrorResponse, description: "OUT_OF_STOCK" })
  async setQuantity(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("variantId", ParseUUIDPipe) variantId: string,
    @Body() dto: SetQuantityDto,
  ): Promise<CartDto> {
    return this.respond(res, await this.cart.setQuantity(cartOwner(req), variantId, dto.quantity));
  }

  @Delete("items/:variantId")
  @ApiOperation({ summary: "Remove a line", operationId: "removeFromCart" })
  @ApiOkResponse({ type: CartDto })
  async remove(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("variantId", ParseUUIDPipe) variantId: string,
  ): Promise<CartDto> {
    return this.respond(res, await this.cart.setQuantity(cartOwner(req), variantId, 0));
  }

  @Delete()
  @ApiOperation({ summary: "Empty the cart", operationId: "clearCart" })
  @ApiOkResponse({ type: CartDto })
  async clear(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<CartDto> {
    return this.respond(res, await this.cart.clear(cartOwner(req)));
  }
}
