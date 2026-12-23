import { Module } from "@nestjs/common";
import { PartnerCredentialModule } from "../partner-credential/partner-credential.module";
import { PartnerController } from "./partner.controller";

@Module({
  imports: [PartnerCredentialModule],
  controllers: [PartnerController],
})
export class PartnerModule {}
