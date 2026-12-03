import { Module } from "@nestjs/common";
import { CustomerModule } from "../customer/customer.module";
import { SampleController } from "./sample.controller";
import { SampleService } from "./sample.service";

@Module({
  imports: [CustomerModule],
  controllers: [SampleController],
  providers: [SampleService],
  exports: [SampleService],
})
export class SampleModule {}
