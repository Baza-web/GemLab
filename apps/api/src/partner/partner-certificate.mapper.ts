import { CertificateStatus, CertificateType, Prisma } from "@prisma/client";
import { toPartnerSubmissionId } from "../partner-submission/partner-submission.mapper";
import { PartnerCertificateStatus } from "./partner-certificate-visibility";

/**
 * Exactly the columns the partner mapper is allowed to read — the query
 * never loads anything else. No customer, no user/staff relation, no
 * photos, no QR token, no verification events: data that is not selected
 * cannot leak through a later mapper mistake.
 */
export const PARTNER_CERTIFICATE_SELECT = {
  certificateNumber: true,
  type: true,
  status: true,
  issuedAt: true,
  updatedAt: true,
  data: true,
  laboratory: { select: { name: true } },
  gemstone: {
    select: { sample: { select: { partnerSubmission: { select: { id: true, partnerGroupId: true } } } } },
  },
  jewelleryItem: {
    select: {
      itemType: true,
      sample: { select: { partnerSubmission: { select: { id: true, partnerGroupId: true } } } },
    },
  },
} satisfies Prisma.CertificateSelect;

export type PartnerCertificateRow = Prisma.CertificateGetPayload<{ select: typeof PARTNER_CERTIFICATE_SELECT }>;

/** Contract fields of `subject` (docs/partner-api.md). Every value except
 * `kind` is a string or null. Type-specific extras (see the mapping table
 * in docs/partner-api.md) are additional string|null keys a client must
 * ignore if it doesn't know them. */
export interface PartnerCertificateSubject {
  kind: "GEMSTONE" | "JEWELLERY";
  species: string | null;
  variety: string | null;
  color: string | null;
  shape: string | null;
  cut: string | null;
  weightCarats: string | null;
  dimensionsMm: string | null;
  transparency: string | null;
  origin: string | null;
  treatment: string | null;
  description: string | null;
  [extra: string]: string | null;
}

export interface PartnerCertificate {
  certificateNumber: string;
  type: CertificateType;
  status: PartnerCertificateStatus;
  issuedAt: string | null;
  statusChangedAt: string | null;
  supersededByCertificateNumber: string | null;
  verificationUrl: string;
  laboratoryName: string;
  subject: PartnerCertificateSubject;
  submissionId: string | null;
}

/** A value "exactly as printed on the certificate": numbers become their
 * plain string form (1.09 -> "1.09"), blank/absent becomes null. Anything
 * that is not a string or a finite number is dropped, never stringified. */
function printed(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function emptySubject(kind: PartnerCertificateSubject["kind"]): PartnerCertificateSubject {
  return {
    kind,
    species: null,
    variety: null,
    color: null,
    shape: null,
    cut: null,
    weightCarats: null,
    dimensionsMm: null,
    transparency: null,
    origin: null,
    treatment: null,
    description: null,
  };
}

/**
 * Builds `subject` from the certificate's own `data` — the findings the
 * laboratory printed — one named field at a time. This is an allow-list:
 * a key that is not read here is not sent, whatever else `data` contains.
 * Deliberately never read, for any type: appraisedValue /
 * appraisedValueCurrency / estimatedValue / currency (money), comments and
 * referenceNumber (free text that can carry internal or customer detail),
 * authorizedBy (a staff member's name), grlRating / ratingLabel.
 *
 * Intake-time registration fields (Gemstone.species, a jewellery item's
 * free-text description, ...) are NOT used as a fallback: they are what
 * was written down at the counter, not what the laboratory certified. The
 * one exception is a jewellery item's `itemType` (RING, PENDANT, ...): a
 * fixed category, already shown on the public verification page.
 */
function buildSubject(row: PartnerCertificateRow): PartnerCertificateSubject {
  const data = (row.data ?? {}) as Record<string, unknown>;

  switch (row.type) {
    case CertificateType.GEMSTONE_IDENTIFICATION:
      return {
        ...emptySubject("GEMSTONE"),
        species: printed(data.species),
        variety: printed(data.variety),
        color: printed(data.color),
        shape: printed(data.shape),
        cut: printed(data.cut),
        weightCarats: printed(data.weightCarats),
        dimensionsMm: printed(data.dimensionsMm),
        transparency: printed(data.transparency),
        origin: printed(data.origin),
        treatment: printed(data.treatmentDisclosure),
        description: printed(data.itemDescription),
      };

    case CertificateType.DIAMOND_GRADING:
      return {
        ...emptySubject("GEMSTONE"),
        color: printed(data.colorGrade),
        shape: printed(data.shape),
        weightCarats: printed(data.caratWeight),
        dimensionsMm: printed(data.measurementsMm),
        clarity: printed(data.clarityGrade),
        cutGrade: printed(data.cutGrade),
        fluorescence: printed(data.fluorescence),
      };

    case CertificateType.COLORED_STONE_ORIGIN:
      return {
        ...emptySubject("GEMSTONE"),
        species: printed(data.species),
        origin: printed(data.originOpinion),
        treatment: printed(data.treatmentDisclosure),
        originConfidence: printed(data.confidenceLevel),
      };

    case CertificateType.PEARL_IDENTIFICATION:
      return {
        ...emptySubject("GEMSTONE"),
        species: printed(data.pearlType),
        shape: printed(data.shape),
        dimensionsMm: printed(data.sizeMm),
        treatment: printed(data.treatmentDisclosure),
        nacreQuality: printed(data.nacreQuality),
      };

    case CertificateType.JEWELLERY_APPRAISAL:
      return {
        ...emptySubject("JEWELLERY"),
        itemType: printed(row.jewelleryItem?.itemType),
        metalType: printed(data.metalType),
        grossWeightGrams: printed(data.grossWeightGrams),
        gemstoneSummary: printed(data.gemstoneSummary),
      };
  }
}

/**
 * Certificate row -> the contract's Certificate object. Every output key
 * is written out by name; the database row is never spread into the
 * response. `verificationBaseUrl` is the public verification page base
 * (PUBLIC_VERIFICATION_BASE_URL, e.g. https://gemlab.baza-boutique.com/verify).
 *
 * `partnerGroupId` is the caller's partner. A certificate can be looked up
 * by any key of the laboratory (its number is public on the verify page),
 * but `submissionId` is only filled in for the partner whose request it
 * answers — otherwise looking up a number would reveal that another
 * partner has a request, and its id.
 */
export function toPartnerCertificate(
  row: PartnerCertificateRow,
  verificationBaseUrl: string,
  partnerGroupId: string,
): PartnerCertificate {
  if (!row.certificateNumber) {
    // Unreachable through the lookup (it filters on issued statuses, and a
    // number is allocated at issue) — refuse rather than emit a half object.
    throw new Error("A certificate without a number is never partner-visible");
  }

  const status = row.status as PartnerCertificateStatus;
  const issuedAt = row.issuedAt ? row.issuedAt.toISOString() : null;
  // The schema has no dedicated status-change column: while a certificate
  // is still ISSUED its status last changed when it was issued; after that
  // the row's own last-modified time is the closest recorded moment.
  const statusChangedAt = status === CertificateStatus.ISSUED ? issuedAt : row.updatedAt.toISOString();

  const linked = row.gemstone?.sample?.partnerSubmission ?? row.jewelleryItem?.sample?.partnerSubmission ?? null;
  const submission = linked && linked.partnerGroupId === partnerGroupId ? linked : null;

  return {
    certificateNumber: row.certificateNumber,
    type: row.type,
    status,
    issuedAt,
    statusChangedAt,
    // No supersession link exists in the schema yet (the amendment flow is
    // a later phase), so there is never a successor to name.
    supersededByCertificateNumber: null,
    verificationUrl: `${verificationBaseUrl.replace(/\/+$/, "")}/${encodeURIComponent(row.certificateNumber)}`,
    laboratoryName: row.laboratory.name,
    subject: buildSubject(row),
    submissionId: submission ? toPartnerSubmissionId(submission.id) : null,
  };
}
