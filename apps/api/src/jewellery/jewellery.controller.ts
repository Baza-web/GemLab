import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { AttachPhotoDto } from "./dto/attach-photo.dto";
import { RegisterJewelleryItemDto } from "./dto/register-jewellery-item.dto";
import { JewelleryService } from "./jewellery.service";

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("jewellery-items")
export class JewelleryController {
  constructor(private readonly jewelleryService: JewelleryService) {}

  @Post()
  @RequirePermission("jewellery:create")
  register(@CurrentUser() user: TenantJwtPayload, @Body() dto: RegisterJewelleryItemDto) {
    return this.jewelleryService.register(user.laboratoryId, dto);
  }

  @Get()
  @RequirePermission("jewellery:read")
  findAll(@CurrentUser() user: TenantJwtPayload, @Query("sampleId") sampleId?: string) {
    return this.jewelleryService.findAll(user.laboratoryId, sampleId);
  }

  @Get(":id")
  @RequirePermission("jewellery:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.jewelleryService.findOneOrThrow(user.laboratoryId, id);
  }

  @Post(":id/photos")
  @RequirePermission("jewellery:create")
  attachPhoto(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: AttachPhotoDto,
  ) {
    return this.jewelleryService.attachPhoto(user.laboratoryId, id, dto);
  }
}
