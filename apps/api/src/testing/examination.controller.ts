import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CreateExaminationDto } from "./dto/create-examination.dto";
import { RecordMeasurementDto } from "./dto/record-measurement.dto";
import { ExaminationService } from "./examination.service";

/**
 * Creating an Examination and recording a Measurement under one are
 * deliberately not gated by a static `@RequirePermission` here — which of
 * `gemstone:examine`/`jewellery:examine` applies depends on the subject of
 * the specific Examination, so ExaminationService checks it dynamically
 * (see the comment there). `JwtTenantAuthGuard` still runs on every route,
 * so these endpoints require a valid tenant session either way.
 */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("examinations")
export class ExaminationController {
  constructor(private readonly examinationService: ExaminationService) {}

  @Post()
  create(@CurrentUser() user: TenantJwtPayload, @Body() dto: CreateExaminationDto) {
    return this.examinationService.create(user.laboratoryId, user, dto);
  }

  @Get()
  @RequirePermission("examination:read")
  findAll(
    @CurrentUser() user: TenantJwtPayload,
    @Query("gemstoneId") gemstoneId?: string,
    @Query("jewelleryItemId") jewelleryItemId?: string,
  ) {
    return this.examinationService.findAll(user.laboratoryId, { gemstoneId, jewelleryItemId });
  }

  @Get(":id")
  @RequirePermission("examination:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.examinationService.findOneOrThrow(user.laboratoryId, id);
  }

  @Post(":id/measurements")
  recordMeasurement(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: RecordMeasurementDto,
  ) {
    return this.examinationService.recordMeasurement(user.laboratoryId, user, id, dto);
  }
}
