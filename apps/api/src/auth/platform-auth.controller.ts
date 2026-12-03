import { Body, Controller, Post } from "@nestjs/common";
import { PlatformAuthService } from "./platform-auth.service";
import { LoginDto } from "./dto/login.dto";

@Controller("platform/auth")
export class PlatformAuthController {
  constructor(private readonly platformAuthService: PlatformAuthService) {}

  @Post("login")
  login(@Body() dto: LoginDto) {
    return this.platformAuthService.login(dto.email, dto.password);
  }
}
