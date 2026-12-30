import { Module } from "@nestjs/common";
import { DocumentModule } from "../document/document.module";
import { CertificateStyleAiService } from "./certificate-style-ai.service";
import { CertificateStyleFilesService } from "./certificate-style-files.service";
import { CertificateStylePrintService } from "./certificate-style-print.service";
import { CertificateStyleController } from "./certificate-style.controller";
import { CertificateStyleService } from "./certificate-style.service";
import { PlatformCertificateStyleController } from "./platform-certificate-style.controller";

/**
 * Each laboratory's own certificate design (docs/certificate-engine.md, "A
 * laboratory's own certificate style"). `CertificateModule` and
 * `DriveBackupModule` use only `CertificateStylePrintService`; nothing here
 * depends on them.
 */
@Module({
  imports: [DocumentModule],
  controllers: [CertificateStyleController, PlatformCertificateStyleController],
  providers: [
    CertificateStyleService,
    CertificateStyleFilesService,
    CertificateStylePrintService,
    CertificateStyleAiService,
  ],
  exports: [CertificateStylePrintService],
})
export class CertificateStyleModule {}
