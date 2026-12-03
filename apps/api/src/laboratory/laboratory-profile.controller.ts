import { Controller, Get, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { TenantJwtPayload } from "../auth/types";
import { LaboratoryService } from "./laboratory.service";

/** Tenant-facing — any authenticated tenant user (no specific permission
 * required, see LaboratoryService.findPublicProfile). Kept as a separate
 * controller from LaboratoryController, which is platform/Super-Admin-only
 * and must never accept a tenant token. */
@UseGuards(JwtTenantAuthGuard)
@Controller("laboratory")
export class LaboratoryProfileController {
  constructor(private readonly laboratoryService: LaboratoryService) {}

  @Get("me")
  findMe(@CurrentUser() user: TenantJwtPayload) {
    return this.laboratoryService.findPublicProfile(user.laboratoryId);
  }
}
