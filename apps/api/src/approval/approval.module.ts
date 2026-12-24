import { Module } from "@nestjs/common";
import { ClientEmailConfig } from "../client-email/client-email.config";
import { ClientEmailSender } from "../client-email/client-email.sender";
import { ApprovalController } from "./approval.controller";
import { ApprovalService } from "./approval.service";

@Module({
  controllers: [ApprovalController],
  providers: [ApprovalService, ClientEmailConfig, ClientEmailSender],
  exports: [ApprovalService],
})
export class ApprovalModule {}
