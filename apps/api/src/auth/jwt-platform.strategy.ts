import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { PlatformJwtPayload } from "./types";
import { getRequiredAuthSecret } from "./secrets";

@Injectable()
export class JwtPlatformStrategy extends PassportStrategy(Strategy, "jwt-platform") {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getRequiredAuthSecret("JWT_PLATFORM_ACCESS_SECRET"),
    });
  }

  validate(payload: PlatformJwtPayload): PlatformJwtPayload {
    if (payload.scope !== "platform") {
      throw new UnauthorizedException("Invalid token scope");
    }
    return payload;
  }
}
