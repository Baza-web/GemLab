import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CreatePartnerCredentialDto } from "./dto/create-partner-credential.dto";
import { CreateReplacementPartnerCredentialDto } from "./dto/create-replacement-partner-credential.dto";
import { PartnerCredentialService } from "./partner-credential.service";

/**
 * Tenant-authenticated only (`JwtTenantAuthGuard` + `PermissionGuard`) —
 * a partner can never mint or list its own credentials. This is the
 * laboratory-side half of the Partner API (docs/architecture.md §6); the
 * partner-authenticated half lives under `/api/v1/partner/*`
 * (`apps/api/src/partner`).
 */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("partner-credentials")
export class PartnerCredentialController {
  constructor(private readonly partnerCredentialService: PartnerCredentialService) {}

  @Post()
  @RequirePermission("partnerCredential:create")
  create(@CurrentUser() user: TenantJwtPayload, @Body() dto: CreatePartnerCredentialDto) {
    return this.partnerCredentialService.create(user.laboratoryId, user.sub, dto);
  }

  /** A second key for the same partner (same group, so it keeps that
   * partner's request history). The raw key is returned once, as for
   * `create`. Another laboratory's credential id is a 404. */
  @Post(":id/replacement")
  @RequirePermission("partnerCredential:create")
  createReplacement(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: CreateReplacementPartnerCredentialDto,
  ) {
    return this.partnerCredentialService.createReplacement(user.laboratoryId, user.sub, id, dto);
  }

  @Get()
  @RequirePermission("partnerCredential:read")
  findAll(@CurrentUser() user: TenantJwtPayload) {
    return this.partnerCredentialService.findAll(user.laboratoryId);
  }

  @Delete(":id")
  @RequirePermission("partnerCredential:create")
  revoke(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    // Revoking is gated on `partnerCredential:create` rather than a
    // separate `partnerCredential:revoke` permission — issuing and
    // revoking a credential are the same security-sensitive capability
    // (docs/permission-matrix.md keeps `sample:create`/`custody:create`
    // similarly paired for "who may act", not split per verb here) and
    // Owner/Admin are the only roles granted either.
    return this.partnerCredentialService.revoke(user.laboratoryId, user.sub, id);
  }
}
