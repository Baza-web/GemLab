import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

/** Resolves the authenticated tenant user + laboratoryId from the JWT.
 * laboratoryId is NEVER taken from a client-supplied body/query param
 * (docs/tenant-isolation.md, layer 2). */
@Injectable()
export class JwtTenantAuthGuard extends AuthGuard("jwt-tenant") {}
