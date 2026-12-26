import { Module } from "@nestjs/common";
import { ClientEmailConfig } from "../client-email/client-email.config";
import { ClientEmailSender } from "../client-email/client-email.sender";
import { PasswordResetController } from "./password-reset.controller";
import { PasswordResetService } from "./password-reset.service";

@Module({
  controllers: [PasswordResetController],
  providers: [PasswordResetService, ClientEmailConfig, ClientEmailSender],
})
export class PasswordResetModule {}
