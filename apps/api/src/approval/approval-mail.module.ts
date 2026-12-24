import { Module } from "@nestjs/common";
import { ClientEmailConfig } from "../client-email/client-email.config";
import { ClientEmailSender } from "../client-email/client-email.sender";
import { ApprovalMail } from "./approval.mail";

/** Apart from ApprovalModule, because sign-up (BillingModule) needs it and
 * ApprovalModule needs BillingModule. */
@Module({
  providers: [ApprovalMail, ClientEmailConfig, ClientEmailSender],
  exports: [ApprovalMail],
})
export class ApprovalMailModule {}
