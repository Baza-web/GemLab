import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { PlatformJwtPayload } from "./types";

@Injectable()
export class JwtPlatformStrategy extends PassportStrategy(Strategy, "jwt-platform") {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_PLATFORM_ACCESS_SECRET ?? "dev-only-insecure-platform-secret",
    });
  }

  validate(payload: PlatformJwtPayload): PlatformJwtPayload {
    if (payload.scope !== "platform") {
      throw new UnauthorizedException("Invalid token scope");
    }
    return payload;
  }
}
