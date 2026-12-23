import { Module } from "@nestjs/common";
import { PartnerCredentialController } from "./partner-credential.controller";
import { PartnerCredentialService } from "./partner-credential.service";

@Module({
  controllers: [PartnerCredentialController],
  providers: [PartnerCredentialService],
  exports: [PartnerCredentialService],
})
export class PartnerCredentialModule {}
