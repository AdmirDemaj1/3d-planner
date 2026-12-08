import { Module } from "@nestjs/common";
import {
  AdminVendorsController,
  VendorApplicationsController,
  VendorInvitationsController,
  VendorPortalController,
} from "./vendors.controller.js";
import { VendorsService } from "./vendors.service.js";

@Module({
  controllers: [
    VendorApplicationsController,
    VendorInvitationsController,
    VendorPortalController,
    AdminVendorsController,
  ],
  providers: [VendorsService],
})
export class VendorsModule {}
