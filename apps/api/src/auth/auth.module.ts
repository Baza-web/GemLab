import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { PlatformAuthController } from "./platform-auth.controller";
import { PlatformAuthService } from "./platform-auth.service";
import { JwtTenantStrategy } from "./jwt-tenant.strategy";
import { JwtPlatformStrategy } from "./jwt-platform.strategy";
import { PermissionGuard } from "./guards/permission.guard";

@Module({
  imports: [PassportModule, JwtModule.register({})],
  controllers: [AuthController, PlatformAuthController],
  providers: [
    AuthService,
    PlatformAuthService,
    JwtTenantStrategy,
    JwtPlatformStrategy,
    PermissionGuard,
  ],
  exports: [AuthService, PlatformAuthService, PermissionGuard],
})
export class AuthModule {}
