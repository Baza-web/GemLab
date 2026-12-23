/**
 * The complete, closed list of Partner API scopes (docs/partner-api.md
 * "Scopes"). A credential's stored `scopes` are exactly what
 * `PartnerScopeGuard` enforces per route — nothing is implied by another
 * scope, and a scope not in this list can never be granted.
 */
export const PARTNER_SCOPES = [
  "partner:ping",
  "partner:certificates:read",
  "partner:submissions:write",
  "partner:submissions:read",
] as const;

export type PartnerScope = (typeof PARTNER_SCOPES)[number];

/** Plain-language meaning of each scope — shown next to the checkboxes on
 * the GemlabOS "Partner access" page and repeated in docs/partner-api.md. */
export const PARTNER_SCOPE_DESCRIPTIONS: Record<PartnerScope, string> = {
  "partner:ping": "Check that the key works (GET /partner/me)",
  "partner:certificates:read": "Look up issued certificates and their current status",
  "partner:submissions:write": "Send and cancel certification requests",
  "partner:submissions:read": "Read certification requests and their progress",
};

/** Granted when the issuer does not choose: every scope. A key meant for
 * the ERP needs all four; a narrower key is an explicit choice. */
export const DEFAULT_PARTNER_SCOPES: readonly PartnerScope[] = PARTNER_SCOPES;
