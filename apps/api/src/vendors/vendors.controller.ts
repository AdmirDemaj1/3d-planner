import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { Authenticated, CurrentUser, Roles } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { ErrorResponse } from "../common/error-response.js";
import { MAX_DOCUMENT_BYTES } from "../storage/file-type.js";
import {
  AcceptInvitationDto,
  AuditLogEntryDto,
  CreateInvitationDto,
  CreateVendorApplicationDto,
  InvitationDto,
  ListVendorsQueryDto,
  VendorDecisionDto,
  VendorDto,
  VendorListDto,
  VendorMemberDto,
  VendorPortalDto,
} from "./dto/vendor.dto.js";
import { VendorsService } from "./vendors.service.js";

const licenceUpload = FileInterceptor("tradeLicence", {
  limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 20 },
});

@ApiTags("vendor applications")
@Authenticated()
@Controller("vendor-applications")
export class VendorApplicationsController {
  constructor(private readonly vendors: VendorsService) {}

  @Post()
  @UseInterceptors(licenceUpload)
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: [
        "legalName",
        "country",
        "tradeLicenceNumber",
        "payoutCountry",
        "contactPhone",
        "tradeLicence",
      ],
      properties: {
        legalName: { type: "string" },
        tradeName: { type: "string" },
        country: { type: "string", example: "AE" },
        tradeLicenceNumber: { type: "string" },
        tradeLicenceExpiry: { type: "string", format: "date" },
        payoutCountry: { type: "string", example: "AE" },
        contactPhone: { type: "string", example: "+971501234567" },
        tradeLicence: {
          type: "string",
          format: "binary",
          description: "PDF, PNG or JPEG, max 10 MB",
        },
      },
    },
  })
  @ApiOperation({
    summary: "Apply to sell on HomeCraft (company details + trade licence)",
    operationId: "applyAsVendor",
  })
  @ApiCreatedResponse({ type: VendorDto })
  @ApiConflictResponse({ type: ErrorResponse })
  apply(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateVendorApplicationDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<VendorDto> {
    if (!file) throw new BadRequestException("The trade licence file is required");
    return this.vendors.apply(user, dto, file.buffer);
  }
}

@ApiTags("vendor invitations")
@Authenticated()
@Controller("vendor-invitations")
export class VendorInvitationsController {
  constructor(private readonly vendors: VendorsService) {}

  @Post("accept")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: "Join a vendor team. Refresh the session afterwards to receive the vendor role.",
    operationId: "acceptVendorInvitation",
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponse })
  async accept(@CurrentUser() user: AuthUser, @Body() dto: AcceptInvitationDto): Promise<void> {
    await this.vendors.acceptInvitation(user, dto.token);
  }
}

@ApiTags("vendor portal")
@Roles("vendor_staff")
@Controller("vendor")
export class VendorPortalController {
  constructor(private readonly vendors: VendorsService) {}

  @Get()
  @ApiOperation({ summary: "The vendor you work for", operationId: "getMyVendor" })
  @ApiOkResponse({ type: VendorPortalDto })
  portal(@CurrentUser() user: AuthUser): Promise<VendorPortalDto> {
    return this.vendors.portal(user);
  }

  @Get("members")
  @ApiOperation({ summary: "Your vendor's team", operationId: "listVendorMembers" })
  @ApiOkResponse({ type: VendorMemberDto, isArray: true })
  members(@CurrentUser() user: AuthUser): Promise<VendorMemberDto[]> {
    return this.vendors.members(user);
  }

  @Get("invitations")
  @Roles("vendor_admin")
  @ApiOperation({ summary: "Outstanding staff invitations", operationId: "listVendorInvitations" })
  @ApiOkResponse({ type: InvitationDto, isArray: true })
  invitations(@CurrentUser() user: AuthUser): Promise<InvitationDto[]> {
    return this.vendors.invitations(user);
  }

  @Post("invitations")
  @Roles("vendor_admin")
  @ApiOperation({ summary: "Invite a team member by email", operationId: "inviteVendorMember" })
  @ApiCreatedResponse({ type: InvitationDto })
  @ApiConflictResponse({ type: ErrorResponse })
  invite(@CurrentUser() user: AuthUser, @Body() dto: CreateInvitationDto): Promise<InvitationDto> {
    return this.vendors.invite(user, dto);
  }

  @Delete("invitations/:id")
  @Roles("vendor_admin")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Revoke an invitation", operationId: "revokeVendorInvitation" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  async revoke(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.vendors.revokeInvitation(user, id);
  }
}

@ApiTags("admin")
@Roles("admin")
@Controller("admin")
export class AdminVendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Get("vendors")
  @ApiOperation({ summary: "Vendor review queue (oldest first)", operationId: "adminListVendors" })
  @ApiOkResponse({ type: VendorListDto })
  list(@Query() query: ListVendorsQueryDto): Promise<VendorListDto> {
    return this.vendors.list(query);
  }

  @Get("vendors/:id")
  @ApiOperation({ summary: "Vendor application details", operationId: "adminGetVendor" })
  @ApiOkResponse({ type: VendorDto })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@Param("id", ParseUUIDPipe) id: string): Promise<VendorDto> {
    return this.vendors.get(id);
  }

  @Get("vendors/:id/trade-licence")
  @ApiOperation({
    summary: "Download the uploaded trade licence",
    operationId: "adminGetTradeLicence",
  })
  @ApiProduces("application/pdf", "image/png", "image/jpeg")
  @ApiOkResponse({ schema: { type: "string", format: "binary" } })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async licence(
    @Param("id", ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.vendors.tradeLicence(id);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body, {
      type: file.contentType,
      disposition: "inline",
      ...(file.contentLength !== undefined ? { length: file.contentLength } : {}),
    });
  }

  @Post("vendors/:id/approve")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Approve a pending (or reinstate a suspended) vendor",
    operationId: "adminApproveVendor",
  })
  @ApiOkResponse({ type: VendorDto })
  @ApiConflictResponse({ type: ErrorResponse })
  approve(
    @CurrentUser() admin: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<VendorDto> {
    return this.vendors.decide(admin.id, id, "approve");
  }

  @Post("vendors/:id/reject")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reject a pending application", operationId: "adminRejectVendor" })
  @ApiOkResponse({ type: VendorDto })
  @ApiConflictResponse({ type: ErrorResponse })
  reject(
    @CurrentUser() admin: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: VendorDecisionDto,
  ): Promise<VendorDto> {
    return this.vendors.decide(admin.id, id, "reject", dto.reason);
  }

  @Post("vendors/:id/suspend")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Suspend an approved vendor (takes effect immediately)",
    operationId: "adminSuspendVendor",
  })
  @ApiOkResponse({ type: VendorDto })
  @ApiConflictResponse({ type: ErrorResponse })
  suspend(
    @CurrentUser() admin: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: VendorDecisionDto,
  ): Promise<VendorDto> {
    return this.vendors.decide(admin.id, id, "suspend", dto.reason);
  }

  @Get("audit-logs")
  @ApiQuery({ name: "entityType", required: false })
  @ApiQuery({ name: "entityId", required: false })
  @ApiOperation({
    summary: "Latest 200 audit log entries, optionally filtered",
    operationId: "adminListAuditLogs",
  })
  @ApiOkResponse({ type: AuditLogEntryDto, isArray: true })
  auditLogs(
    @Query("entityType") entityType?: string,
    @Query("entityId") entityId?: string,
  ): Promise<AuditLogEntryDto[]> {
    return this.vendors.auditLog(entityType, entityId);
  }
}
