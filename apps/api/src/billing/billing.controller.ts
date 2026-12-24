import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Injectable,
  NotFoundException,
  Post,
  RawBodyRequest,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { JwtTenantAuthGuard } from "../auth/guards/jwt-tenant-auth.guard";
import { TenantJwtPayload } from "../auth/types";
import { PrismaService } from "../prisma/prisma.service";
import { BillingConfig } from "./billing.config";
import { BillingService } from "./billing.service";
import { ChangePlanDto, ChoosePlanDto } from "./dto/choose-plan.dto";
import { SignupDto } from "./dto/signup.dto";
import { SignupService } from "./signup.service";
import { isStripeSignatureValid } from "./stripe-signature";

/** Money is the owner's business alone. */
@Injectable()
export class LaboratoryOwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user: TenantJwtPayload }>().user;
    if (!user.roles.includes("LABORATORY_OWNER")) {
      throw new ForbiddenException("Only the laboratory's owner can see or change the plan.");
    }
    return true;
  }
}

/** No guards — intentionally public: online sign-up, and Stripe's notices,
 * which prove themselves with a signature. */
@Controller("public")
export class PublicBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly signups: SignupService,
    private readonly config: BillingConfig,
  ) {}

  @Get("signup")
  offer() {
    return this.billing.offer();
  }

  @Post("signup")
  signUp(@Body() dto: SignupDto, @Req() req: Request) {
    return this.signups.signUp(dto, req.ip ?? "unknown");
  }

  @Post("stripe-webhook")
  @HttpCode(200)
  async notice(@Req() req: RawBodyRequest<Request>, @Headers("stripe-signature") signature?: string) {
    if (!this.config.enabled) throw new NotFoundException();
    if (!req.rawBody || !isStripeSignatureValid(req.rawBody, signature, this.config.webhookSecret)) {
      throw new BadRequestException("Bad signature");
    }
    await this.billing.handleNotice(JSON.parse(req.rawBody.toString("utf8")));
    return { received: true };
  }
}

/** The laboratory always comes from the token. */
@UseGuards(JwtTenantAuthGuard, LaboratoryOwnerGuard)
@Controller("laboratory/billing")
export class LaboratoryBillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  overview(@CurrentUser() user: TenantJwtPayload) {
    return this.billing.overview(user.laboratoryId);
  }

  /** On return from Stripe's page, without waiting for its notice. */
  @Post("refresh")
  @HttpCode(200)
  async refresh(@CurrentUser() user: TenantJwtPayload) {
    await this.billing.sync(user.laboratoryId);
    return this.billing.overview(user.laboratoryId);
  }

  @Post("plan")
  async startPlan(@CurrentUser() user: TenantJwtPayload, @Body() dto: ChoosePlanDto) {
    return this.billing.startPlan(user.laboratoryId, await this.email(user), dto.tier);
  }

  @Post("starter-pack")
  async startStarterPack(@CurrentUser() user: TenantJwtPayload) {
    return this.billing.startStarterPack(user.laboratoryId, await this.email(user));
  }

  @Post("change-plan")
  @HttpCode(200)
  async changePlan(@CurrentUser() user: TenantJwtPayload, @Body() dto: ChangePlanDto) {
    await this.billing.changePlan(user.laboratoryId, dto.tier, dto.freeNow);
    return this.billing.overview(user.laboratoryId);
  }

  @Post("portal")
  openPortal(@CurrentUser() user: TenantJwtPayload) {
    return this.billing.openPortal(user.laboratoryId);
  }

  private async email(user: TenantJwtPayload): Promise<string> {
    return (await this.prisma.user.findUniqueOrThrow({ where: { id: user.sub }, select: { email: true } })).email;
  }
}
