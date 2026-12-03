import { Module } from "@nestjs/common";
import { SampleModule } from "../sample/sample.module";
import { DocumentModule } from "../document/document.module";
import { JewelleryController } from "./jewellery.controller";
import { JewelleryService } from "./jewellery.service";

@Module({
  imports: [SampleModule, DocumentModule],
  controllers: [JewelleryController],
  providers: [JewelleryService],
  exports: [JewelleryService],
})
export class JewelleryModule {}
