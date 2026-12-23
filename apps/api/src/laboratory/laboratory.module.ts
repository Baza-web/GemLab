import { Module } from "@nestjs/common";
import { DocumentModule } from "../document/document.module";
import { LaboratoryController } from "./laboratory.controller";
import { LaboratoryProfileController } from "./laboratory-profile.controller";
import { LaboratorySignatureService } from "./laboratory-signature.service";
import { LaboratoryService } from "./laboratory.service";

@Module({
  imports: [DocumentModule],
  controllers: [LaboratoryController, LaboratoryProfileController],
  providers: [LaboratoryService, LaboratorySignatureService],
  exports: [LaboratoryService, LaboratorySignatureService],
})
export class LaboratoryModule {}
