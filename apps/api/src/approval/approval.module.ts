import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { ApprovalController } from "./approval.controller";
import { ApprovalMailModule } from "./approval-mail.module";
import { ApprovalService } from "./approval.service";

@Module({
  imports: [ApprovalMailModule, BillingModule],
  controllers: [ApprovalController],
  providers: [ApprovalService],
})
export class ApprovalModule {}
