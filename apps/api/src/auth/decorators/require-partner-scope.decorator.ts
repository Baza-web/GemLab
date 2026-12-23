import { SetMetadata } from "@nestjs/common";
import type { PartnerScope } from "../../partner-credential/partner-scopes";

export const PARTNER_SCOPE_KEY = "gemlab:required-partner-scope";

/** Marks a partner-authenticated handler as requiring one Partner API
 * scope (docs/partner-api.md "Scopes"). Enforced by PartnerScopeGuard —
 * the Partner API's counterpart of `@RequirePermission` / PermissionGuard. */
export const RequirePartnerScope = (scope: PartnerScope) => SetMetadata(PARTNER_SCOPE_KEY, scope);
