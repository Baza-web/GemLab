import { Module } from "@nestjs/common";
import { PlatformDemoRequestController, PublicDemoRequestController } from "./demo-request.controller";
import { DemoRequestService } from "./demo-request.service";

@Module({
  controllers: [PublicDemoRequestController, PlatformDemoRequestController],
  providers: [DemoRequestService],
})
export class DemoRequestModule {}
