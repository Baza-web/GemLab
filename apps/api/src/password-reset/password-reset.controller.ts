import { Body, Controller, HttpCode, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { ForgotPasswordDto, ResetPasswordDto } from "./dto/password-reset.dto";
import { PasswordResetService } from "./password-reset.service";

/** No guards — intentionally public: for people who can't sign in. */
@Controller("auth")
export class PasswordResetController {
  constructor(private readonly passwords: PasswordResetService) {}

  @Post("forgot-password")
  @HttpCode(200)
  ask(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.passwords.ask(dto.email, req.ip ?? "unknown");
  }

  @Post("reset-password")
  @HttpCode(200)
  set(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.passwords.set(dto.token, dto.password, req.ip ?? "unknown");
  }
}
