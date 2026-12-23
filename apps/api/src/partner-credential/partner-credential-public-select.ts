/** Never echo `hashedKey` back to clients — same convention as
 * `DOCUMENT_PUBLIC_SELECT` (apps/api/src/document/document-public-select.ts)
 * for `Document.storageKey`. Also excludes `laboratoryId`/`createdByUserId`
 * raw FK noise from the list/create response shape; callers that need them
 * read them off the full row internally. */
export const PARTNER_CREDENTIAL_PUBLIC_SELECT = {
  id: true,
  name: true,
  keyPrefix: true,
  partnerGroupId: true,
  scopes: true,
  revokedAt: true,
  lastUsedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;
