import { Module } from "@nestjs/common";
import { GemstoneModule } from "../gemstone/gemstone.module";
import { JewelleryModule } from "../jewellery/jewellery.module";
import { DocumentModule } from "../document/document.module";
import { SubscriptionModule } from "../subscription/subscription.module";
import { BackupQueueModule } from "../drive-backup/backup-queue.module";
import { ClientEmailQueueModule } from "../client-email/client-email-queue.module";
import { LaboratoryModule } from "../laboratory/laboratory.module";
import { CertificateStyleModule } from "../certificate-style/certificate-style.module";
import { CertificateController } from "./certificate.controller";
import { CertificateService } from "./certificate.service";

@Module({
  imports: [
    GemstoneModule,
    JewelleryModule,
    DocumentModule,
    LaboratoryModule,
    BackupQueueModule,
    SubscriptionModule,
    ClientEmailQueueModule,
    CertificateStyleModule,
  ],
  controllers: [CertificateController],
  providers: [CertificateService],
  exports: [CertificateService],
})
export class CertificateModule {}
