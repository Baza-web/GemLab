import { Body, Controller, Post } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { TenantLoginDto } from "./dto/login.dto";

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  login(@Body() dto: TenantLoginDto) {
    return this.authService.login(dto.laboratorySlug, dto.email, dto.password);
  }
}
