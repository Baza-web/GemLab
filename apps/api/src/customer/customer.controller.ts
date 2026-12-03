import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { TenantJwtPayload } from "../auth/types";
import { CustomerService } from "./customer.service";
import { CreateCustomerDto } from "./dto/create-customer.dto";
import { UpdateCustomerDto } from "./dto/update-customer.dto";

@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("customers")
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Post()
  @RequirePermission("customer:create")
  create(@CurrentUser() user: TenantJwtPayload, @Body() dto: CreateCustomerDto) {
    return this.customerService.create(user.laboratoryId, dto);
  }

  @Get()
  @RequirePermission("customer:read")
  findAll(@CurrentUser() user: TenantJwtPayload) {
    return this.customerService.findAll(user.laboratoryId);
  }

  @Get(":id")
  @RequirePermission("customer:read")
  findOne(@CurrentUser() user: TenantJwtPayload, @Param("id") id: string) {
    return this.customerService.findOneOrThrow(user.laboratoryId, id);
  }

  @Patch(":id")
  @RequirePermission("customer:update")
  update(
    @CurrentUser() user: TenantJwtPayload,
    @Param("id") id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customerService.update(user.laboratoryId, id, dto);
  }
}
