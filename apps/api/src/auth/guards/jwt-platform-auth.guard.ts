import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

/** Super Admin (Baza Group) authentication. Never resolves a laboratoryId and
 * never grants access to tenant business tables by itself — see
 * docs/tenant-isolation.md on audited support-access grants. */
@Injectable()
export class JwtPlatformAuthGuard extends AuthGuard("jwt-platform") {}
