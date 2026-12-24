import { Module } from "@nestjs/common";
import { ApprovalModule } from "../approval/approval.module";
import { AuthModule } from "../auth/auth.module";
import { SubscriptionModule } from "../subscription/subscription.module";
import { BillingConfig } from "./billing.config";
import { LaboratoryBillingController, LaboratoryOwnerGuard, PublicBillingController } from "./billing.controller";
import { BillingService } from "./billing.service";
import { SignupService } from "./signup.service";
import { StripeClient } from "./stripe.client";

@Module({
  imports: [ApprovalModule, AuthModule, SubscriptionModule],
  controllers: [PublicBillingController, LaboratoryBillingController],
  providers: [BillingConfig, BillingService, SignupService, StripeClient, LaboratoryOwnerGuard],
})
export class BillingModule {}
