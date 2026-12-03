import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "./prisma/prisma.module";
import { StorageModule } from "./storage/storage.module";
import { AuthModule } from "./auth/auth.module";
import { LaboratoryModule } from "./laboratory/laboratory.module";
import { CustomerModule } from "./customer/customer.module";
import { DocumentModule } from "./document/document.module";
import { SampleModule } from "./sample/sample.module";
import { HealthController } from "./health/health.controller";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    StorageModule,
    AuthModule,
    LaboratoryModule,
    CustomerModule,
    DocumentModule,
    SampleModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
