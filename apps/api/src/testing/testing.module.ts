import { Module } from "@nestjs/common";
import { GemstoneModule } from "../gemstone/gemstone.module";
import { JewelleryModule } from "../jewellery/jewellery.module";
import { TestingMethodController } from "./testing-method.controller";
import { TestingMethodService } from "./testing-method.service";
import { ExaminationController } from "./examination.controller";
import { ExaminationService } from "./examination.service";

@Module({
  imports: [GemstoneModule, JewelleryModule],
  controllers: [TestingMethodController, ExaminationController],
  providers: [TestingMethodService, ExaminationService],
  exports: [TestingMethodService, ExaminationService],
})
export class TestingModule {}
