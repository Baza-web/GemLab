import { PartnerSubmissionStatus } from "@prisma/client";

/**
 * "Open" = still in progress. Idempotency of `POST /partner/submissions`
 * and the partial unique index `partner_submissions_open_external_reference_key`
 * (see the partner_api_v1 migration) are both defined over exactly these
 * two statuses — keep the three in step.
 *
 * CERTIFIED, REJECTED and CANCELLED are closed: nothing transitions out of
 * them, and the same externalReference may be requested again afterwards.
 */
export const OPEN_PARTNER_SUBMISSION_STATUSES = [
  PartnerSubmissionStatus.REQUESTED,
  PartnerSubmissionStatus.RECEIVED,
] as const;

/** The partner's own claims about the item (docs/partner-api.md). Never
 * laboratory findings — they only pre-fill the intake form for staff. */
export const DECLARED_KEYS = ["species", "variety", "weightCarats", "color", "shape"] as const;

export type DeclaredKey = (typeof DECLARED_KEYS)[number];
export type DeclaredValues = Record<DeclaredKey, string | null>;

export const PARTNER_SUBMISSION_LIST_DEFAULT_LIMIT = 50;
export const PARTNER_SUBMISSION_LIST_MAX_LIMIT = 100;
