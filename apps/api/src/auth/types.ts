export interface TenantJwtPayload {
  sub: string; // userId
  laboratoryId: string;
  scope: "tenant";
  roles: string[];
  permissions: string[];
}

export interface PlatformJwtPayload {
  sub: string; // platformUserId
  scope: "platform";
}

/**
 * Request context attached by `PartnerAuthGuard` for an external partner
 * (e.g. Baza ERP) authenticating with a scoped `PartnerCredential` API key
 * (docs/architecture.md §6). Deliberately NOT a `TenantJwtPayload` — a
 * partner is not a tenant user, holds no roles, and its `scopes` are a
 * narrow, explicit allow-list (e.g. `["partner:ping"]`), never the full
 * tenant permission set. `authType: "partner"` lets any shared code tell
 * the two apart at a glance.
 */
export interface PartnerAuthContext {
  laboratoryId: string;
  credentialId: string;
  credentialName: string;
  /** The partner this key belongs to: its own id for a normally issued key,
   * the replaced key's group for a replacement. Certification requests are
   * scoped by it (docs/partner-api.md "Partners and keys"). */
  partnerGroupId: string;
  scopes: string[];
  authType: "partner";
}

export type AnyJwtPayload = TenantJwtPayload | PlatformJwtPayload;
