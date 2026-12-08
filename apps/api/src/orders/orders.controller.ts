import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import type { Request, Response } from "express";
import { Authenticated, CurrentUser, Public, Roles } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { applyCartCookie, cartOwner } from "../cart/cart.controller.js";
import { ErrorResponse } from "../common/error-response.js";
import { TrustedOriginGuard } from "../common/trusted-origin.guard.js";
import type { Env } from "../config/env.js";
import {
  CancelOrderDto,
  CheckoutDto,
  CheckoutOptionsDto,
  ListOrdersQueryDto,
  OrderDto,
  OrderListDto,
  UpdateOrderStatusDto,
} from "./orders.dto.js";
import { OrdersService } from "./orders.service.js";

const ORDER_NUMBER = /^HC-\d{6,}$/;

function orderNumber(value: string): string {
  if (!ORDER_NUMBER.test(value)) throw new BadRequestException("Invalid order number");
  return value;
}

@ApiTags("checkout")
@UseGuards(TrustedOriginGuard)
@Controller("checkout")
export class CheckoutController {
  private readonly secure: boolean;

  constructor(
    config: ConfigService<Env, true>,
    private readonly orders: OrdersService,
  ) {
    this.secure = ["staging", "production"].includes(config.get("NODE_ENV", { infer: true }));
  }

  @Get("options")
  @Public()
  @ApiOperation({
    summary: "Payment methods, delivery areas and delivery fee rule",
    operationId: "getCheckoutOptions",
  })
  @ApiOkResponse({ type: CheckoutOptionsDto })
  options(): Promise<CheckoutOptionsDto> {
    return this.orders.options();
  }

  @Post()
  @Authenticated()
  @ApiHeader({
    name: "Idempotency-Key",
    required: true,
    description:
      "A unique value per checkout attempt (e.g. a UUID). Retrying with the same key returns the same order.",
  })
  @ApiOperation({ summary: "Place an order from the cart", operationId: "checkout" })
  @ApiCreatedResponse({ type: OrderDto })
  @ApiConflictResponse({ type: ErrorResponse, description: "OUT_OF_STOCK or PRICE_CHANGED" })
  async checkout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: CheckoutDto,
    @Headers("idempotency-key") key?: string,
  ): Promise<OrderDto> {
    if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key header is required");
    }
    return applyCartCookie(
      res,
      await this.orders.checkout(user, cartOwner(req), dto, key),
      this.secure,
    );
  }
}

@ApiTags("orders")
@Authenticated()
@Controller("orders")
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({ summary: "Your orders, newest first", operationId: "listMyOrders" })
  @ApiOkResponse({ type: OrderListDto })
  list(@CurrentUser() user: AuthUser, @Query() query: ListOrdersQueryDto): Promise<OrderListDto> {
    return this.orders.listMine(user.id, query);
  }

  @Get(":number")
  @ApiOperation({ summary: "One of your orders", operationId: "getMyOrder" })
  @ApiOkResponse({ type: OrderDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@CurrentUser() user: AuthUser, @Param("number") number: string): Promise<OrderDto> {
    return this.orders.getMine(user.id, orderNumber(number));
  }

  @Post(":number/cancel")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Cancel your order while it is still 'placed'",
    operationId: "cancelMyOrder",
  })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ type: ErrorResponse })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param("number") number: string,
    @Body() dto: CancelOrderDto,
  ): Promise<OrderDto> {
    return this.orders.cancelMine(user, orderNumber(number), dto.reason);
  }
}

@ApiTags("admin orders")
@Roles("admin")
@Controller("admin/orders")
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @ApiOperation({ summary: "All orders, newest first", operationId: "adminListOrders" })
  @ApiOkResponse({ type: OrderListDto })
  list(@Query() query: ListOrdersQueryDto): Promise<OrderListDto> {
    return this.orders.listAll(query);
  }

  @Get(":number")
  @ApiOperation({ summary: "Order with customer details", operationId: "adminGetOrder" })
  @ApiOkResponse({ type: OrderDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@Param("number") number: string): Promise<OrderDto> {
    return this.orders.getAny(orderNumber(number));
  }

  @Post(":number/status")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Confirm, ship (with tracking), deliver or cancel (restores stock)",
    operationId: "adminUpdateOrderStatus",
  })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ type: ErrorResponse })
  status(
    @CurrentUser() admin: AuthUser,
    @Param("number") number: string,
    @Body() dto: UpdateOrderStatusDto,
  ): Promise<OrderDto> {
    return this.orders.updateStatus(admin.id, orderNumber(number), dto);
  }

  @Post(":number/refund")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Record a refund made outside the platform",
    operationId: "adminRefundOrder",
  })
  @ApiOkResponse({ type: OrderDto })
  @ApiConflictResponse({ type: ErrorResponse })
  refund(
    @CurrentUser() admin: AuthUser,
    @Param("number") number: string,
    @Body() dto: CancelOrderDto,
  ): Promise<OrderDto> {
    return this.orders.markRefunded(admin.id, orderNumber(number), dto.reason ?? "Refund issued");
  }
}
