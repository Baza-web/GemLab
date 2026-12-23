import { Body, Controller, Get, HttpCode, Param, Post, UseFilters, UseGuards } from "@nestjs/common";
import { CurrentPartner } from "../auth/decorators/current-partner.decorator";
import { RequirePartnerScope } from "../auth/decorators/require-partner-scope.decorator";
import { PartnerAuthGuard } from "../auth/guards/partner-auth.guard";
import { PartnerScopeGuard } from "../auth/guards/partner-scope.guard";
import { PartnerAuthContext } from "../auth/types";
import { CertificateStatusBatchDto } from "./certificate-status-batch.dto";
import { PartnerCertificateService } from "./partner-certificate.service";
import { PartnerExceptionFilter } from "./partner-exception.filter";
import { PartnerRateLimitGuard } from "./partner-rate-limit.guard";

/**
 * Certificate lookup for a partner (docs/partner-api.md "Certificate
 * object"). Read-only, scope `partner:certificates:read`, and always
 * limited to the key's own laboratory.
 */
@UseGuards(PartnerAuthGuard, PartnerRateLimitGuard, PartnerScopeGuard)
@UseFilters(PartnerExceptionFilter)
@Controller("partner/certificates")
export class PartnerCertificatesController {
  constructor(private readonly partnerCertificateService: PartnerCertificateService) {}

  /** Declared before `:certificateNumber` only for readability — it is a
   * POST, so it can never be mistaken for a lookup of a certificate
   * numbered "status". */
  @Post("status")
  @HttpCode(200)
  @RequirePartnerScope("partner:certificates:read")
  status(@CurrentPartner() partner: PartnerAuthContext, @Body() dto: CertificateStatusBatchDto) {
    return this.partnerCertificateService.findStatuses(partner.laboratoryId, dto.certificateNumbers);
  }

  @Get(":certificateNumber")
  @RequirePartnerScope("partner:certificates:read")
  findOne(@CurrentPartner() partner: PartnerAuthContext, @Param("certificateNumber") certificateNumber: string) {
    return this.partnerCertificateService.findByNumberOrThrow(partner.laboratoryId, certificateNumber);
  }
}
