import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as argon2 from "argon2";
import { PrismaService } from "../prisma/prisma.service";
import { PlatformJwtPayload } from "./types";

@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.platformUser.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const passwordValid = await argon2.verify(user.passwordHash, password);
    if (!passwordValid) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const payload: PlatformJwtPayload = { sub: user.id, scope: "platform" };

    const accessToken = this.jwt.sign(payload, {
      secret: process.env.JWT_PLATFORM_ACCESS_SECRET ?? "dev-only-insecure-platform-secret",
      expiresIn: process.env.JWT_ACCESS_TTL ?? "15m",
    });
    const refreshToken = this.jwt.sign(payload, {
      secret: process.env.JWT_PLATFORM_REFRESH_SECRET ?? "dev-only-insecure-platform-refresh-secret",
      expiresIn: process.env.JWT_REFRESH_TTL ?? "30d",
    });

    return { accessToken, refreshToken };
  }

  static async hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain);
  }
}
