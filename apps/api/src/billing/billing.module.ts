import { Module } from "@nestjs/common";
import { ApprovalMailModule } from "../approval/approval-mail.module";
import { AuthModule } from "../auth/auth.module";
import { SubscriptionModule } from "../subscription/subscription.module";
import { BillingConfig } from "./billing.config";
import { LaboratoryBillingController, LaboratoryOwnerGuard, PublicBillingController } from "./billing.controller";
import { BillingService } from "./billing.service";
import { SignupService } from "./signup.service";
import { StripeClient } from "./stripe.client";

@Module({
  imports: [ApprovalMailModule, AuthModule, SubscriptionModule],
  controllers: [PublicBillingController, LaboratoryBillingController],
  providers: [BillingConfig, BillingService, SignupService, StripeClient, LaboratoryOwnerGuard],
  exports: [BillingService],
})
export class BillingModule {}
