import { Controller, Get, UseFilters, UseGuards } from "@nestjs/common";
import { CurrentPartner } from "../auth/decorators/current-partner.decorator";
import { RequirePartnerScope } from "../auth/decorators/require-partner-scope.decorator";
import { PartnerAuthGuard } from "../auth/guards/partner-auth.guard";
import { PartnerScopeGuard } from "../auth/guards/partner-scope.guard";
import { PartnerAuthContext } from "../auth/types";
import { PrismaService } from "../prisma/prisma.service";
import { PartnerExceptionFilter } from "./partner-exception.filter";
import { PartnerRateLimitGuard } from "./partner-rate-limit.guard";

/**
 * Partner-authenticated namespace (docs/partner-api.md) — guarded by
 * `PartnerAuthGuard`, never `JwtTenantAuthGuard`. Every controller under
 * `/api/v1/partner` uses the same three guards in the same order:
 * authenticate the key (401), apply the per-key rate limit (429), check
 * the route's declared scope (403).
 *
 * `GET /partner/me` is the connectivity check: it proves a key
 * authenticates and says which laboratory and scopes it resolves to. It
 * carries no business data.
 */
@UseGuards(PartnerAuthGuard, PartnerRateLimitGuard, PartnerScopeGuard)
@UseFilters(PartnerExceptionFilter)
@Controller("partner")
export class PartnerController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("me")
  @RequirePartnerScope("partner:ping")
  async me(@CurrentPartner() partner: PartnerAuthContext) {
    const laboratory = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: partner.laboratoryId },
      select: { name: true },
    });

    return {
      laboratoryId: partner.laboratoryId,
      laboratoryName: laboratory.name,
      scopes: partner.scopes,
      credentialName: partner.credentialName,
    };
  }
}
