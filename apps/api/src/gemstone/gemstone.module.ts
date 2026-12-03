import { Module } from "@nestjs/common";
import { SampleModule } from "../sample/sample.module";
import { DocumentModule } from "../document/document.module";
import { GemstoneController } from "./gemstone.controller";
import { GemstoneService } from "./gemstone.service";

@Module({
  imports: [SampleModule, DocumentModule],
  controllers: [GemstoneController],
  providers: [GemstoneService],
  exports: [GemstoneService],
})
export class GemstoneModule {}
