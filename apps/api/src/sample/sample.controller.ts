import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { SampleStatus } from "@prisma/client";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { RecordCustodyEventDto } from "./dto/record-custody-event.dto";
import { RegisterSampleDto } from "./dto/register-sample.dto";
import { SampleService } from "./sample.service";

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("samples")
export class SampleController {
  constructor(private readonly sampleService: SampleService) {}

  @Post()
  @RequirePermission("sample:create")
  register(@CurrentUser() user: TenantJwtPayload, @Body() dto: RegisterSampleDto) {
    return this.sampleService.register(user.laboratoryId, dto);
  }

  @Get()
  @RequirePermission("sample:read")
  findAll(@CurrentUser() user: TenantJwtPayload, @Query("status") status?: SampleStatus) {
    return this.sampleService.findAll(user.laboratoryId, status);
  }

  @Get(":id")
  @RequirePermission("sample:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.sampleService.findOneOrThrow(user.laboratoryId, id);
  }

  @Post(":id/custody-events")
  @RequirePermission("custody:create")
  recordCustodyEvent(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: RecordCustodyEventDto,
  ) {
    return this.sampleService.recordCustodyEvent(user.laboratoryId, id, user.sub, dto);
  }
}
