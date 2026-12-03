import { Module } from "@nestjs/common";
import { LaboratoryController } from "./laboratory.controller";
import { LaboratoryProfileController } from "./laboratory-profile.controller";
import { LaboratoryService } from "./laboratory.service";

@Module({
  controllers: [LaboratoryController, LaboratoryProfileController],
  providers: [LaboratoryService],
  exports: [LaboratoryService],
})
export class LaboratoryModule {}
