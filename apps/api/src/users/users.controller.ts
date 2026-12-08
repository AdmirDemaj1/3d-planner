import { Body, Controller, Get, Patch } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Authenticated, CurrentUser } from "../auth/decorators.js";
import type { AuthUser } from "../auth/roles.js";
import { MeDto, UpdateMeDto } from "./users.dto.js";
import { UsersService } from "./users.service.js";

@ApiTags("account")
@Authenticated()
@Controller("me")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: "The signed-in user's profile", operationId: "getMe" })
  @ApiOkResponse({ type: MeDto })
  async me(@CurrentUser() user: AuthUser): Promise<MeDto> {
    return (await this.users.loadProfile(user.id)).me;
  }

  @Patch()
  @ApiOperation({ summary: "Update name or preferred language", operationId: "updateMe" })
  @ApiOkResponse({ type: MeDto })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateMeDto): Promise<MeDto> {
    return this.users.updateMe(user.id, dto);
  }
}
