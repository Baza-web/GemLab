import { CertificateStatus } from "@prisma/client";

/**
 * The ONLY certificate statuses a partner can ever see (docs/partner-api.md
 * "Certificate object"). DRAFT / PENDING_APPROVAL / CANCELLED certificates
 * are never returned — every partner-facing query filters on this list, so
 * such a certificate is indistinguishable from one that does not exist.
 */
export const PARTNER_VISIBLE_CERTIFICATE_STATUSES = [
  CertificateStatus.ISSUED,
  CertificateStatus.AMENDED,
  CertificateStatus.SUPERSEDED,
  CertificateStatus.REVOKED,
] as const;

export type PartnerCertificateStatus = (typeof PARTNER_VISIBLE_CERTIFICATE_STATUSES)[number];
