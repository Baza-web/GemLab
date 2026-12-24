import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { PartnerCredentialModule } from "../partner-credential/partner-credential.module";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { PlatformAuthController } from "./platform-auth.controller";
import { PlatformAuthService } from "./platform-auth.service";
import { JwtTenantStrategy } from "./jwt-tenant.strategy";
import { JwtPlatformStrategy } from "./jwt-platform.strategy";
import { PartnerApiKeyStrategy } from "./partner-api-key.strategy";
import { PlatformAccessService } from "../platform-access/platform-access.service";
import { PermissionGuard } from "./guards/permission.guard";

@Module({
  imports: [PassportModule, JwtModule.register({}), PartnerCredentialModule],
  controllers: [AuthController, PlatformAuthController],
  providers: [
    AuthService,
    PlatformAuthService,
    PlatformAccessService,
    JwtTenantStrategy,
    JwtPlatformStrategy,
    PartnerApiKeyStrategy,
    PermissionGuard,
  ],
  exports: [AuthService, PlatformAuthService, PermissionGuard],
})
export class AuthModule {}
