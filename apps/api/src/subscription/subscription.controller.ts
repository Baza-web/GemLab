import { Body, Controller, Get, Param, ParseEnumPipe, Patch, Put, Req, UseGuards } from "@nestjs/common";
import { PlanTier } from "@prisma/client";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { RequirePermission } from "../auth/decorators/require-permission.decorator";
import { JwtPlatformAuthGuard } from "../auth/guards/jwt-platform-auth.guard";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { PermissionGuard } from "../auth/guards/permission.guard";
import { PlatformJwtPayload, TenantJwtPayload } from "../auth/types";
import { SetSubscriptionDto } from "./dto/set-subscription.dto";
import { UpdatePlanDto } from "./dto/update-plan.dto";
import { SubscriptionService } from "./subscription.service";

/** A laboratory's own allowance. The laboratory always comes from the token.
 * Same `certificate:read` as the certificate list it is shown beside. */
@UseGuards(JwtTenantAuthGuard, PermissionGuard)
@Controller("laboratory/certificate-allowance")
export class CertificateAllowanceController {
  constructor(private readonly subscriptions: SubscriptionService) {}

  @Get()
  @RequirePermission("certificate:read")
  get(@CurrentUser() user: TenantJwtPayload) {
    return this.subscriptions.getAllowance(user.laboratoryId);
  }
}

/** Super Admin only — never exposed to tenant users. */
@UseGuards(JwtPlatformAuthGuard)
@Controller("platform")
export class PlatformSubscriptionController {
  constructor(private readonly subscriptions: SubscriptionService) {}

  @Get("plans")
  listPlans() {
    return this.subscriptions.listPlans();
  }

  @Patch("plans/:tier")
  updatePlan(
    @Param("tier", new ParseEnumPipe(PlanTier)) tier: PlanTier,
    @Body() dto: UpdatePlanDto,
    @Req() req: { user: PlatformJwtPayload },
  ) {
    return this.subscriptions.updatePlan(tier, dto, req.user.sub);
  }

  @Get("laboratories/:id/subscription")
  getSubscription(@Param("id") id: string) {
    return this.subscriptions.getAllowance(id);
  }

  @Put("laboratories/:id/subscription")
  setSubscription(
    @Param("id") id: string,
    @Body() dto: SetSubscriptionDto,
    @Req() req: { user: PlatformJwtPayload },
  ) {
    return this.subscriptions.setSubscription(id, dto, req.user.sub);
  }
}

/** No guards — intentionally public: the pricing page reads it. */
@Controller("public/plans")
export class PublicPlansController {
  constructor(private readonly subscriptions: SubscriptionService) {}

  @Get()
  list() {
    return this.subscriptions.listPublicPlans();
  }
}
