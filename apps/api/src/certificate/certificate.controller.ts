import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { CertificateStatus } from "@prisma/client";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CertificateService } from "./certificate.service";
import { CreateCertificateDto } from "./dto/create-certificate.dto";
import { IssueCertificateDto } from "./dto/issue-certificate.dto";
import { RecordPrintEventDto } from "./dto/record-print-event.dto";
import { RevokeCertificateDto } from "./dto/revoke-certificate.dto";

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("certificates")
export class CertificateController {
  constructor(private readonly certificateService: CertificateService) {}

  @Post()
  @RequirePermission("certificate:create")
  createDraft(@CurrentUser() user: TenantJwtPayload, @Body() dto: CreateCertificateDto) {
    return this.certificateService.createDraft(user.laboratoryId, user.sub, dto);
  }

  @Get()
  @RequirePermission("certificate:read")
  findAll(@CurrentUser() user: TenantJwtPayload, @Query("status") status?: CertificateStatus) {
    return this.certificateService.findAll(user.laboratoryId, status);
  }

  /** Backs the GemlabOS "Find & Reprint" screen — same `certificate:read`
   * permission as every other read route here. Registered before `:id` so
   * Nest's route matching doesn't treat "search" as an `:id` value. */
  @Get("search")
  @RequirePermission("certificate:read")
  search(@CurrentUser() user: TenantJwtPayload, @Query("q") q?: string) {
    return this.certificateService.search(user.laboratoryId, q ?? "");
  }

  @Get(":id")
  @RequirePermission("certificate:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.certificateService.findOneOrThrow(user.laboratoryId, id);
  }

  /** Backs the GemlabOS "QR Management" detail/analytics page — same
   * `certificate:read` permission as every other read route here, no new
   * permission invented for it. */
  @Get(":id/verification-events")
  @RequirePermission("certificate:read")
  verificationEvents(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.certificateService.getVerificationStats(user.laboratoryId, id);
  }

  /** Backs the GemlabOS certificate "Preview" screen — same
   * `certificate:read` permission as every other read route here. Works
   * for a DRAFT certificate too (see CertificateService.getPreview). */
  @Get(":id/preview")
  @RequirePermission("certificate:read")
  preview(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.certificateService.getPreview(user.laboratoryId, id);
  }

  /** `certificateNumber` in the body is optional — absent/blank keeps the
   * automatic numbering. Supplying one is part of issuing, so it sits
   * behind the same `certificate:issue` permission, not a new one. */
  @Post(":id/issue")
  @RequirePermission("certificate:issue")
  issue(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: IssueCertificateDto) {
    return this.certificateService.issue(user.laboratoryId, id, user.sub, dto);
  }

  /** Logged by the Preview screen right before it opens the print dialog
   * on an ISSUED certificate. laboratoryId/userId always come from the
   * session (never the body) — the DTO below only accepts `layouts` and
   * `includedTerms`. */
  @Post(":id/print-events")
  @RequirePermission("certificate:read")
  recordPrintEvent(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() body: RecordPrintEventDto,
  ) {
    return this.certificateService.recordPrintEvent(
      user.laboratoryId,
      id,
      user.sub,
      body.layouts,
      body.includedTerms,
    );
  }

  @Get(":id/print-events")
  @RequirePermission("certificate:read")
  printHistory(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.certificateService.getPrintHistory(user.laboratoryId, id);
  }

  /** Owner/Admin only (see prisma/seed.ts's CERTIFICATE_REVOCATION_PERMISSIONS
   * comment) — final and irreversible, see CertificateService.revoke. */
  @Post(":id/revoke")
  @RequirePermission("certificate:revoke")
  revoke(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: RevokeCertificateDto) {
    return this.certificateService.revoke(user.laboratoryId, id, user.sub, dto.reasonCategory, dto.reason);
  }
}
