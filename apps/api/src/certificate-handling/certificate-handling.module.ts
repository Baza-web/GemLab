import { Module } from "@nestjs/common";
import { CertificateHandlingController } from "./certificate-handling.controller";
import { CertificateHandlingService } from "./certificate-handling.service";

@Module({
  controllers: [CertificateHandlingController],
  providers: [CertificateHandlingService],
  exports: [CertificateHandlingService],
})
export class CertificateHandlingModule {}
