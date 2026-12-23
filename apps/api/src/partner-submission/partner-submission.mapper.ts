import { CertificateStatus, CertificateType, Prisma } from "@prisma/client";
import { DECLARED_KEYS, DeclaredValues } from "./partner-submission.constants";

/** External form of a PartnerSubmission id (docs/partner-api.md): the
 * database id with a `sub_` prefix, so a submission id can never be
 * mistaken for any other identifier the partner holds. */
export const PARTNER_SUBMISSION_ID_PREFIX = "sub_";

export function toPartnerSubmissionId(id: string): string {
  return `${PARTNER_SUBMISSION_ID_PREFIX}${id}`;
}

/** `sub_<id>` -> `<id>`; null for anything that is not in that form (the
 * caller answers 404 — a malformed id is just an id that doesn't exist). */
export function fromPartnerSubmissionId(externalId: string): string | null {
  if (!externalId.startsWith(PARTNER_SUBMISSION_ID_PREFIX)) {
    return null;
  }
  const id = externalId.slice(PARTNER_SUBMISSION_ID_PREFIX.length);
  return /^[a-z0-9]{1,64}$/.test(id) ? id : null;
}

/** What both views load. Nothing about the customer is selected at all. */
export const PARTNER_SUBMISSION_INCLUDE = {
  sample: {
    select: {
      id: true,
      sampleNumber: true,
      status: true,
      gemstones: { select: { id: true, gemstoneNumber: true }, orderBy: { createdAt: "asc" } },
      jewelleryItems: { select: { id: true, jewelleryNumber: true }, orderBy: { createdAt: "asc" } },
    },
  },
  partnerCredential: { select: { id: true, name: true } },
} satisfies Prisma.PartnerSubmissionInclude;

export type PartnerSubmissionRow = Prisma.PartnerSubmissionGetPayload<{
  include: typeof PARTNER_SUBMISSION_INCLUDE;
}>;

/** Stored `certificateSnapshot`: [[certificateNumber, status], ...]. */
export type CertificateSnapshot = Array<[string, string]>;

export function readCertificateSnapshot(value: unknown): CertificateSnapshot {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (entry): entry is [string, string] =>
      Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string",
  );
}

/** Always all five keys, each a string or null — whatever was stored. */
export function readDeclared(value: unknown): DeclaredValues {
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const declared = {} as DeclaredValues;
  for (const key of DECLARED_KEYS) {
    const raw = source[key];
    declared[key] = typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
  }
  return declared;
}

/** The contract's Submission object (docs/partner-api.md). */
export interface PartnerSubmissionView {
  id: string;
  externalReference: string;
  status: string;
  itemKind: string;
  requestedCertificateType: string;
  description: string;
  declared: DeclaredValues;
  notes: string | null;
  sampleNumber: string | null;
  certificateNumbers: string[];
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Row -> what the partner sees. An explicit allow-list, never a spread of
 * the row: internal ids (laboratory, credential, sample) and anything
 * about who handled the request at the laboratory stay inside.
 * `certificateNumbers` comes from the stored snapshot — the same value
 * whose change moves `updatedAt` — so the two can never disagree.
 */
export function toPartnerSubmissionView(row: PartnerSubmissionRow): PartnerSubmissionView {
  return {
    id: toPartnerSubmissionId(row.id),
    externalReference: row.externalReference,
    status: row.status,
    itemKind: row.itemKind,
    requestedCertificateType: row.requestedCertificateType,
    description: row.description,
    declared: readDeclared(row.declared),
    notes: row.notes,
    sampleNumber: row.sample?.sampleNumber ?? null,
    certificateNumbers: readCertificateSnapshot(row.certificateSnapshot).map(([number]) => number),
    rejectionReason: row.rejectionReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface StaffSubmissionCertificate {
  id: string;
  certificateNumber: string | null;
  status: CertificateStatus;
  type: CertificateType;
}

/** What GemlabOS "Partner requests" shows: the partner's view plus the
 * internal ids staff need to follow the request to its sample, items and
 * certificates (drafts included). */
export interface StaffSubmissionView {
  id: string;
  externalReference: string;
  status: string;
  itemKind: string;
  requestedCertificateType: string;
  description: string;
  declared: DeclaredValues;
  notes: string | null;
  rejectionReason: string | null;
  /** The key that sent the request. */
  partnerCredential: { id: string; name: string };
  /** The partner (key group) the request belongs to. `name` is the name of
   * the group's first key — the name staff gave the partner — so requests
   * sent with a replacement key still read as the same partner. */
  partner: { groupId: string; name: string };
  sample: {
    id: string;
    sampleNumber: string;
    status: string;
    gemstones: { id: string; gemstoneNumber: string }[];
    jewelleryItems: { id: string; jewelleryNumber: string }[];
  } | null;
  certificates: StaffSubmissionCertificate[];
  createdAt: string;
  updatedAt: string;
}

export function toStaffSubmissionView(
  row: PartnerSubmissionRow,
  certificates: StaffSubmissionCertificate[],
  partnerName: string,
): StaffSubmissionView {
  return {
    id: row.id,
    externalReference: row.externalReference,
    status: row.status,
    itemKind: row.itemKind,
    requestedCertificateType: row.requestedCertificateType,
    description: row.description,
    declared: readDeclared(row.declared),
    notes: row.notes,
    rejectionReason: row.rejectionReason,
    partnerCredential: { id: row.partnerCredential.id, name: row.partnerCredential.name },
    partner: { groupId: row.partnerGroupId, name: partnerName },
    sample: row.sample
      ? {
          id: row.sample.id,
          sampleNumber: row.sample.sampleNumber,
          status: row.sample.status,
          gemstones: row.sample.gemstones,
          jewelleryItems: row.sample.jewelleryItems,
        }
      : null,
    certificates,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
