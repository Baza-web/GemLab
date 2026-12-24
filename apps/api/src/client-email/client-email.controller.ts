import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ClientEmailKind } from "@prisma/client";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { ClientEmailService } from "./client-email.service";
import { UpdateClientEmailSettingsDto } from "./dto/update-client-email-settings.dto";

/** docs/client-emails.md, "Who may do what". */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("client-emails")
export class ClientEmailController {
  constructor(private readonly clientEmails: ClientEmailService) {}

  @Get("settings")
  @RequirePermission("laboratory:update")
  getSettings(@CurrentUser() user: TenantJwtPayload) {
    return this.clientEmails.getSettings(user.laboratoryId);
  }

  @Put("settings")
  @RequirePermission("laboratory:update")
  updateSettings(@CurrentUser() user: TenantJwtPayload, @Body() dto: UpdateClientEmailSettingsDto) {
    return this.clientEmails.updateSettings(user.laboratoryId, user.sub, dto);
  }

  @Get("preview")
  @RequirePermission("laboratory:update")
  preview(@CurrentUser() user: TenantJwtPayload, @Query("kind") kind?: string) {
    return this.clientEmails.preview(
      user.laboratoryId,
      kind === ClientEmailKind.DISPATCHED ? ClientEmailKind.DISPATCHED : ClientEmailKind.READY,
    );
  }

  @Post("test")
  @HttpCode(200)
  @RequirePermission("laboratory:update")
  sendTest(@CurrentUser() user: TenantJwtPayload) {
    return this.clientEmails.sendTest(user.laboratoryId, user.sub);
  }

  /** Separate from the issued-certificates list on purpose: this one carries
   * client names and addresses, so it needs the permission to see clients. */
  @Get("certificates")
  @RequirePermission("customer:read")
  statuses(@CurrentUser() user: TenantJwtPayload, @Query("ids") ids?: string) {
    this.alsoRequire(user, "certificate:read");
    return this.clientEmails.statuses(user.laboratoryId, String(ids ?? "").split(","));
  }

  @Post("certificates/:id/send")
  @HttpCode(200)
  @RequirePermission("certificate:handle")
  sendNow(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    this.alsoRequire(user, "customer:read");
    return this.clientEmails.sendNow(user.laboratoryId, user.sub, id);
  }

  private alsoRequire(user: TenantJwtPayload, permission: string): void {
    if (!user.permissions.includes(permission)) {
      throw new ForbiddenException(`Missing required permission: ${permission}`);
    }
  }
}
