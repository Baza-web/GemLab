import { Module } from "@nestjs/common";
import { PartnerScopeGuard } from "../auth/guards/partner-scope.guard";
import { PartnerCredentialModule } from "../partner-credential/partner-credential.module";
import { PartnerSubmissionModule } from "../partner-submission/partner-submission.module";
import { PartnerCertificateService } from "./partner-certificate.service";
import { PartnerCertificatesController } from "./partner-certificates.controller";
import { PartnerRateLimitGuard } from "./partner-rate-limit.guard";
import { PartnerRateLimiter } from "./partner-rate-limiter.service";
import { PartnerSubmissionsController } from "./partner-submissions.controller";
import { PartnerController } from "./partner.controller";

@Module({
  imports: [PartnerCredentialModule, PartnerSubmissionModule],
  controllers: [PartnerController, PartnerCertificatesController, PartnerSubmissionsController],
  providers: [PartnerCertificateService, PartnerRateLimiter, PartnerRateLimitGuard, PartnerScopeGuard],
})
export class PartnerModule {}
