import { Module } from "@nestjs/common";
import { ClientEmailQueueModule } from "../client-email/client-email-queue.module";
import { CertificateHandlingController } from "./certificate-handling.controller";
import { CertificateHandlingService } from "./certificate-handling.service";

@Module({
  imports: [ClientEmailQueueModule],
  controllers: [CertificateHandlingController],
  providers: [CertificateHandlingService],
  exports: [CertificateHandlingService],
})
export class CertificateHandlingModule {}
