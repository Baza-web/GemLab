import { Injectable } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";

/** Partner API authentication (docs/architecture.md §6) — resolves
 * `laboratoryId`/`credentialId`/`scopes` from a scoped `PartnerCredential`
 * API key, never from a client-supplied param. Fully separate from
 * `JwtTenantAuthGuard`/`JwtPlatformAuthGuard` — a partner credential can
 * never be used on a tenant/platform-only route and vice versa. */
@Injectable()
export class PartnerAuthGuard extends AuthGuard("partner-api-key") {}
