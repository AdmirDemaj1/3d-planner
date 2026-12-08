import { Module } from "@nestjs/common";
import { CartModule } from "../cart/cart.module.js";
import {
  AdminOrdersController,
  CheckoutController,
  OrdersController,
} from "./orders.controller.js";
import { OrdersService } from "./orders.service.js";
import { PayOnDeliveryProvider, PaymentProviders } from "./payments/payment-provider.js";

@Module({
  imports: [CartModule],
  controllers: [CheckoutController, OrdersController, AdminOrdersController],
  providers: [OrdersService, PayOnDeliveryProvider, PaymentProviders],
})
export class OrdersModule {}
