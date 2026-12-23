import { Module } from "@nestjs/common";
import {
  CertificateAllowanceController,
  PlatformSubscriptionController,
  PublicPlansController,
} from "./subscription.controller";
import { SubscriptionService } from "./subscription.service";

@Module({
  controllers: [CertificateAllowanceController, PlatformSubscriptionController, PublicPlansController],
  providers: [SubscriptionService],
  exports: [SubscriptionService],
})
export class SubscriptionModule {}
