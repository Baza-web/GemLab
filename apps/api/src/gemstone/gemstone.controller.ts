import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { AttachPhotoDto } from "./dto/attach-photo.dto";
import { RegisterGemstoneDto } from "./dto/register-gemstone.dto";
import { GemstoneService } from "./gemstone.service";

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("gemstones")
export class GemstoneController {
  constructor(private readonly gemstoneService: GemstoneService) {}

  @Post()
  @RequirePermission("gemstone:create")
  register(@CurrentUser() user: TenantJwtPayload, @Body() dto: RegisterGemstoneDto) {
    return this.gemstoneService.register(user.laboratoryId, dto);
  }

  @Get()
  @RequirePermission("gemstone:read")
  findAll(@CurrentUser() user: TenantJwtPayload, @Query("sampleId") sampleId?: string) {
    return this.gemstoneService.findAll(user.laboratoryId, sampleId);
  }

  @Get(":id")
  @RequirePermission("gemstone:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.gemstoneService.findOneOrThrow(user.laboratoryId, id);
  }

  @Post(":id/photos")
  @RequirePermission("gemstone:create")
  attachPhoto(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: AttachPhotoDto,
  ) {
    return this.gemstoneService.attachPhoto(user.laboratoryId, id, dto);
  }
}
