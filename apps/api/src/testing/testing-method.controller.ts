import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CreateTestingMethodDto } from "./dto/create-testing-method.dto";
import { CreateTestingMethodVersionDto } from "./dto/create-testing-method-version.dto";
import { TestingMethodService } from "./testing-method.service";

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("testing-methods")
export class TestingMethodController {
  constructor(private readonly testingMethodService: TestingMethodService) {}

  @Post()
  @RequirePermission("testingmethod:manage")
  create(@CurrentUser() user: TenantJwtPayload, @Body() dto: CreateTestingMethodDto) {
    return this.testingMethodService.create(user.laboratoryId, dto);
  }

  @Post(":id/versions")
  @RequirePermission("testingmethod:manage")
  createVersion(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: CreateTestingMethodVersionDto,
  ) {
    return this.testingMethodService.createVersion(user.laboratoryId, id, dto);
  }

  @Get()
  @RequirePermission("testingmethod:read")
  findAll(@CurrentUser() user: TenantJwtPayload) {
    return this.testingMethodService.findAll(user.laboratoryId);
  }

  @Get(":id")
  @RequirePermission("testingmethod:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.testingMethodService.findOneOrThrow(user.laboratoryId, id);
  }
}
