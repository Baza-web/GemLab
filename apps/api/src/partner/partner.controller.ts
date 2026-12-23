import { Controller, Get, UseGuards } from "@nestjs/common";
import { CurrentPartner } from "../auth/decorators/current-partner.decorator";
import { PartnerAuthGuard } from "../auth/guards/partner-auth.guard";
import { PartnerAuthContext } from "../auth/types";
import { PartnerCredentialService } from "../partner-credential/partner-credential.service";

/**
 * Partner-authenticated namespace (docs/api-architecture.md "Partner
 * API") — guarded by `PartnerAuthGuard`, never `JwtTenantAuthGuard`.
 * `GET /partner/me` is Phase 0's only route here: it exists purely to
 * prove the whole plumbing works end-to-end (key issued → authenticated →
 * resolves the right laboratory). No sample/gemstone/certificate data is
 * exposed yet — that is explicitly deferred to a later phase
 * (PROGRESS.md "Next up").
 */
@UseGuards(PartnerAuthGuard)
@Controller("partner")
export class PartnerController {
  constructor(private readonly partnerCredentialService: PartnerCredentialService) {}

  @Get("me")
  me(@CurrentPartner() partner: PartnerAuthContext) {
    // Explicit scope check, same pattern as ExaminationService
    // (docs/permission-matrix.md "Phase 3 additions") rather than a
    // static decorator — kept consistent even though Phase 0 has exactly
    // one scope, since a later phase adds more per-route scopes without
    // changing this shape.
    this.partnerCredentialService.assertHasScope(partner.scopes, "partner:ping");

    return {
      laboratoryId: partner.laboratoryId,
      scopes: partner.scopes,
      credentialName: partner.credentialName,
    };
  }
}
