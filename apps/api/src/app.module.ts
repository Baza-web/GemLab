import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "./prisma/prisma.module";
import { StorageModule } from "./storage/storage.module";
import { AuthModule } from "./auth/auth.module";
import { LaboratoryModule } from "./laboratory/laboratory.module";
import { CustomerModule } from "./customer/customer.module";
import { DocumentModule } from "./document/document.module";
import { SampleModule } from "./sample/sample.module";
import { GemstoneModule } from "./gemstone/gemstone.module";
import { JewelleryModule } from "./jewellery/jewellery.module";
import { CertificateModule } from "./certificate/certificate.module";
import { CertificateStyleModule } from "./certificate-style/certificate-style.module";
import { CertificateHandlingModule } from "./certificate-handling/certificate-handling.module";
import { PublicVerifyModule } from "./public-verify/public-verify.module";
import { TestingModule } from "./testing/testing.module";
import { PartnerCredentialModule } from "./partner-credential/partner-credential.module";
import { PartnerModule } from "./partner/partner.module";
import { SubscriptionModule } from "./subscription/subscription.module";
import { DemoRequestModule } from "./demo-request/demo-request.module";
import { DriveBackupModule } from "./drive-backup/drive-backup.module";
import { ClientEmailModule } from "./client-email/client-email.module";
import { PasswordResetModule } from "./password-reset/password-reset.module";
import { ApprovalModule } from "./approval/approval.module";
import { BillingModule } from "./billing/billing.module";
import { HealthController } from "./health/health.controller";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    StorageModule,
    AuthModule,
    LaboratoryModule,
    CustomerModule,
    DocumentModule,
    SampleModule,
    GemstoneModule,
    JewelleryModule,
    CertificateModule,
    CertificateStyleModule,
    CertificateHandlingModule,
    PublicVerifyModule,
    TestingModule,
    PartnerCredentialModule,
    PartnerModule,
    SubscriptionModule,
    DemoRequestModule,
    DriveBackupModule,
    ClientEmailModule,
    PasswordResetModule,
    ApprovalModule,
    BillingModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
