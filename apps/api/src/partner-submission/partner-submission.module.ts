import { Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { CustomerModule } from "../customer/customer.module";
import { GemstoneModule } from "../gemstone/gemstone.module";
import { JewelleryModule } from "../jewellery/jewellery.module";
import { SampleModule } from "../sample/sample.module";
import { CertificateChangeInterceptor } from "./certificate-change.interceptor";
import { PartnerSubmissionController } from "./partner-submission.controller";
import { PartnerSubmissionService } from "./partner-submission.service";

/**
 * Partner certification requests (docs/partner-api.md). Owns the
 * PartnerSubmission table and both ways into it: the staff controller here
 * (`/api/v1/partner-submissions`, tenant JWT) and the service the
 * partner-authenticated controllers in `apps/api/src/partner` call.
 * Intake goes through the existing Sample / Gemstone / Jewellery services.
 */
@Module({
  imports: [SampleModule, CustomerModule, GemstoneModule, JewelleryModule],
  controllers: [PartnerSubmissionController],
  providers: [PartnerSubmissionService, { provide: APP_INTERCEPTOR, useClass: CertificateChangeInterceptor }],
  exports: [PartnerSubmissionService],
})
export class PartnerSubmissionModule {}
