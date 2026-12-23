import { Module } from "@nestjs/common";
import { GemstoneModule } from "../gemstone/gemstone.module";
import { JewelleryModule } from "../jewellery/jewellery.module";
import { DocumentModule } from "../document/document.module";
import { LaboratoryModule } from "../laboratory/laboratory.module";
import { CertificateController } from "./certificate.controller";
import { CertificateService } from "./certificate.service";

@Module({
  imports: [GemstoneModule, JewelleryModule, DocumentModule, LaboratoryModule],
  controllers: [CertificateController],
  providers: [CertificateService],
  exports: [CertificateService],
})
export class CertificateModule {}
