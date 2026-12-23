import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { IsEnum, IsOptional } from "class-validator";
import { PartnerSubmissionStatus } from "@prisma/client";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { AcceptPartnerSubmissionDto } from "./dto/accept-partner-submission.dto";
import { RejectPartnerSubmissionDto } from "./dto/reject-partner-submission.dto";
import { PartnerSubmissionService } from "./partner-submission.service";

class ListStaffSubmissionsQueryDto {
  @IsOptional()
  @IsEnum(PartnerSubmissionStatus)
  status?: PartnerSubmissionStatus;
}

/**
 * Laboratory-side half of partner certification requests — backs the
 * GemlabOS "Partner requests" page. Tenant-authenticated only
 * (`JwtTenantAuthGuard` + `PermissionGuard`); a partner key can never call
 * these (its half lives under `/api/v1/partner/submissions`).
 *
 * `partnerSubmission:read` to see the queue, `partnerSubmission:manage` to
 * accept or reject. Accepting also needs whatever the ordinary intake
 * screen would need for what it registers (`sample:create`, ...) — checked
 * in PartnerSubmissionService.accept. docs/permission-matrix.md
 * "Partner API v1 additions".
 */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("partner-submissions")
export class PartnerSubmissionController {
  constructor(private readonly partnerSubmissionService: PartnerSubmissionService) {}

  @Get()
  @RequirePermission("partnerSubmission:read")
  findAll(@CurrentUser() user: TenantJwtPayload, @Query() query: ListStaffSubmissionsQueryDto) {
    return this.partnerSubmissionService.listForStaff(user.laboratoryId, query.status);
  }

  @Get(":id")
  @RequirePermission("partnerSubmission:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.partnerSubmissionService.findOneForStaff(user.laboratoryId, id);
  }

  @Post(":id/accept")
  @HttpCode(200)
  @RequirePermission("partnerSubmission:manage")
  accept(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: AcceptPartnerSubmissionDto) {
    return this.partnerSubmissionService.accept(user, id, dto);
  }

  @Post(":id/reject")
  @HttpCode(200)
  @RequirePermission("partnerSubmission:manage")
  reject(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: RejectPartnerSubmissionDto) {
    return this.partnerSubmissionService.reject(user, id, dto);
  }
}
