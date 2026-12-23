import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PartnerCredentialService } from "../../partner-credential/partner-credential.service";
import { PARTNER_SCOPE_KEY } from "../decorators/require-partner-scope.decorator";
import { PartnerAuthContext } from "../types";

/**
 * Enforces `@RequirePartnerScope('partner:...')` against the scopes stored
 * on the authenticated `PartnerCredential`. Must run after PartnerAuthGuard
 * so `request.user` is the partner context.
 *
 * Unlike PermissionGuard, a handler with NO declared scope is refused, not
 * allowed: every partner route must say what it needs, so a new route can
 * never become reachable by any key just because its decorator was
 * forgotten.
 */
@Injectable()
export class PartnerScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly partnerCredentialService: PartnerCredentialService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string | undefined>(PARTNER_SCOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest();
    const partner = request.user as PartnerAuthContext | undefined;

    if (!required || !partner || partner.authType !== "partner") {
      throw new ForbiddenException("This route is not available to this partner key");
    }

    this.partnerCredentialService.assertHasScope(partner.scopes ?? [], required);
    return true;
  }
}
