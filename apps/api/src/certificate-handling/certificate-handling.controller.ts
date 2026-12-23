import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CertificateHandlingService } from "./certificate-handling.service";
import { RecordHandlingNoteDto, ReportHandlingProblemDto } from "./dto/record-handling-note.dto";

/** A distinct top-level path (not nested under /certificates/:id) on
 * purpose — Nest matches routes in registration order across controllers,
 * and CertificateController already has a `:id` GET at `/certificates/:id`
 * that a nested `/certificates/issued` could collide with depending on
 * module import order. Keeping this fully separate avoids that class of
 * bug entirely rather than relying on import ordering to get it right. */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("issued-certificates")
export class CertificateHandlingController {
  constructor(private readonly certificateHandlingService: CertificateHandlingService) {}

  @Get()
  @RequirePermission("certificate:read")
  list(@CurrentUser() user: TenantJwtPayload, @Query("stage") stage?: string, @Query("q") q?: string) {
    return this.certificateHandlingService.list(user.laboratoryId, { stage, q });
  }

  @Get(":id")
  @RequirePermission("certificate:read")
  getOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.certificateHandlingService.getOne(user.laboratoryId, id);
  }

  @Post(":id/check")
  @RequirePermission("certificate:handle")
  check(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: RecordHandlingNoteDto) {
    return this.certificateHandlingService.recordCheck(user.laboratoryId, id, user.sub, dto.note);
  }

  @Post(":id/dispatch")
  @RequirePermission("certificate:handle")
  dispatch(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string, @Body() dto: RecordHandlingNoteDto) {
    return this.certificateHandlingService.recordDispatch(user.laboratoryId, id, user.sub, dto.note);
  }

  @Post(":id/problem")
  @RequirePermission("certificate:handle")
  reportProblem(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: ReportHandlingProblemDto,
  ) {
    return this.certificateHandlingService.reportProblem(user.laboratoryId, id, user.sub, dto.note);
  }
}
