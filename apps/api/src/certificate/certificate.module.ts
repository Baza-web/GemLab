import { Module } from "@nestjs/common";
import { GemstoneModule } from "../gemstone/gemstone.module";
import { JewelleryModule } from "../jewellery/jewellery.module";
import { DocumentModule } from "../document/document.module";
import { SubscriptionModule } from "../subscription/subscription.module";
import { CertificateController } from "./certificate.controller";
import { CertificateService } from "./certificate.service";

@Module({
  imports: [GemstoneModule, JewelleryModule, DocumentModule, SubscriptionModule],
  controllers: [CertificateController],
  providers: [CertificateService],
  exports: [CertificateService],
})
export class CertificateModule {}
