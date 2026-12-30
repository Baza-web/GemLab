export type CertificateType =
  | "GEMSTONE_IDENTIFICATION"
  | "DIAMOND_GRADING"
  | "COLORED_STONE_ORIGIN"
  | "JEWELLERY_APPRAISAL"
  | "PEARL_IDENTIFICATION";

export type CertificateStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "ISSUED"
  | "AMENDED"
  | "SUPERSEDED"
  | "REVOKED"
  | "CANCELLED";

export type CertificateRevocationReasonCategory =
  | "ISSUED_IN_ERROR"
  | "DETAILS_INCORRECT"
  | "STONE_ALTERED"
  | "SUSPECTED_FRAUD"
  | "OTHER";

export const CERTIFICATE_REVOCATION_REASON_LABELS: Record<CertificateRevocationReasonCategory, string> = {
  ISSUED_IN_ERROR: "Issued in error",
  DETAILS_INCORRECT: "Details incorrect",
  STONE_ALTERED: "Stone altered",
  SUSPECTED_FRAUD: "Suspected fraud",
  OTHER: "Other",
};

export const CERTIFICATE_TYPE_LABELS: Record<CertificateType, string> = {
  GEMSTONE_IDENTIFICATION: "Gemstone Identification Report",
  DIAMOND_GRADING: "Diamond Grading Report",
  COLORED_STONE_ORIGIN: "Colored Stone Origin Report",
  JEWELLERY_APPRAISAL: "Jewellery Appraisal Certificate",
  PEARL_IDENTIFICATION: "Pearl Identification Report",
};

export interface CertificateFieldSpec {
  key: string;
  label: string;
  required: boolean;
  type: "text" | "number";
}

/** Mirrors apps/api/src/certificate/dto/*-data.dto.ts exactly — one entry
 * per field on the matching DTO class. Keep these two lists in sync. */
export const CERTIFICATE_FIELDS_BY_TYPE: Record<CertificateType, CertificateFieldSpec[]> = {
  GEMSTONE_IDENTIFICATION: [
    { key: "referenceNumber", label: "Reference", required: false, type: "text" },
    { key: "itemDescription", label: "Item", required: false, type: "text" },
    { key: "species", label: "Species", required: true, type: "text" },
    { key: "variety", label: "Variety", required: false, type: "text" },
    { key: "color", label: "Color", required: false, type: "text" },
    { key: "shape", label: "Shape", required: false, type: "text" },
    { key: "cut", label: "Cut", required: false, type: "text" },
    { key: "transparency", label: "Transparency", required: false, type: "text" },
    { key: "weightCarats", label: "Weight (carats)", required: false, type: "number" },
    { key: "dimensionsMm", label: "Dimension (mm)", required: false, type: "text" },
    { key: "origin", label: "Origin", required: false, type: "text" },
    { key: "treatmentDisclosure", label: "Treatment disclosure", required: false, type: "text" },
    { key: "comments", label: "Comments", required: false, type: "text" },
    { key: "grlRating", label: "Rating (%)", required: false, type: "number" },
    { key: "ratingLabel", label: "Rating label (e.g. Exceptional)", required: false, type: "text" },
    { key: "appraisedValue", label: "Appraised value", required: false, type: "number" },
    { key: "appraisedValueCurrency", label: "Appraised value currency", required: false, type: "text" },
    { key: "authorizedBy", label: "Authorized by (named signatory)", required: false, type: "text" },
  ],
  DIAMOND_GRADING: [
    { key: "shape", label: "Shape", required: true, type: "text" },
    { key: "caratWeight", label: "Carat weight", required: true, type: "number" },
    { key: "colorGrade", label: "Color grade", required: true, type: "text" },
    { key: "clarityGrade", label: "Clarity grade", required: true, type: "text" },
    { key: "cutGrade", label: "Cut grade", required: false, type: "text" },
    { key: "measurementsMm", label: "Measurements (mm)", required: false, type: "text" },
    { key: "fluorescence", label: "Fluorescence", required: false, type: "text" },
    { key: "comments", label: "Comments", required: false, type: "text" },
  ],
  COLORED_STONE_ORIGIN: [
    { key: "species", label: "Species", required: true, type: "text" },
    { key: "originOpinion", label: "Origin opinion", required: true, type: "text" },
    { key: "confidenceLevel", label: "Confidence level", required: false, type: "text" },
    { key: "treatmentDisclosure", label: "Treatment disclosure", required: false, type: "text" },
    { key: "comments", label: "Comments", required: false, type: "text" },
  ],
  JEWELLERY_APPRAISAL: [
    { key: "metalType", label: "Metal type", required: true, type: "text" },
    { key: "grossWeightGrams", label: "Gross weight (grams)", required: true, type: "number" },
    { key: "gemstoneSummary", label: "Gemstone summary", required: false, type: "text" },
    { key: "estimatedValue", label: "Estimated value", required: false, type: "number" },
    { key: "currency", label: "Currency", required: false, type: "text" },
    { key: "comments", label: "Comments", required: false, type: "text" },
  ],
  PEARL_IDENTIFICATION: [
    { key: "pearlType", label: "Pearl type", required: true, type: "text" },
    { key: "shape", label: "Shape", required: true, type: "text" },
    { key: "sizeMm", label: "Size (mm)", required: false, type: "text" },
    { key: "nacreQuality", label: "Nacre quality", required: false, type: "text" },
    { key: "treatmentDisclosure", label: "Treatment disclosure", required: false, type: "text" },
    { key: "comments", label: "Comments", required: false, type: "text" },
  ],
};

export interface Sample {
  id: string;
  sampleNumber: string;
  description: string;
  status: string;
  customerId?: string | null;
  /** The customer can no longer be changed (a certificate has been issued). */
  customerLocked?: boolean;
}

export interface Gemstone {
  id: string;
  gemstoneNumber: string;
  species: string;
  variety?: string | null;
  color?: string | null;
  shape?: string | null;
  weightCarats?: string | null;
  dimensionsMm?: string | null;
}

export interface JewelleryItem {
  id: string;
  jewelleryNumber: string;
  itemType: string;
  metalType?: string | null;
  grossWeightGrams?: string | null;
  description: string;
}

export interface Customer {
  id: string;
  fullName?: string | null;
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  country?: string;
  type?: CustomerType;
  isActive?: boolean;
  /** false = asked not to be e-mailed about certificates. */
  certificateEmails?: boolean;
}

export type CustomerType =
  | "INDIVIDUAL"
  | "DEALER"
  | "JEWELLERY_BUSINESS"
  | "MANUFACTURER"
  | "RETAILER"
  | "CORPORATE";

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  DEALER: "Gem dealer / trader",
  JEWELLERY_BUSINESS: "Jewellery business",
  MANUFACTURER: "Manufacturer",
  RETAILER: "Retailer",
  CORPORATE: "Other company",
  INDIVIDUAL: "Private individual",
};

export interface QrIdentifier {
  id: string;
  qrCode: string;
}

export interface Certificate {
  id: string;
  laboratoryId: string;
  certificateNumber: string | null;
  type: CertificateType;
  status: CertificateStatus;
  gemstoneId: string | null;
  jewelleryItemId: string | null;
  data: Record<string, unknown>;
  issuedAt: string | null;
  issuedByUser?: { id: string; fullName: string } | null;
  qrIdentifier: QrIdentifier | null;
  createdAt: string;
  /** Total public verification lookups ever recorded against this
   * certificate's QR/certificate number — see "QR Management". Always 0
   * for a DRAFT certificate (no QrIdentifier exists yet to scan). */
  scanCount?: number;
}

export type VerificationLookupType = "CERTIFICATE_NUMBER" | "QR_CODE";

export interface VerificationEventSummary {
  id: string;
  lookupType: VerificationLookupType;
  resultStatus: string;
  createdAt: string;
}

export interface CertificateVerificationStats {
  certificate: Certificate;
  totalScans: number;
  last7DaysScans: number;
  events: VerificationEventSummary[];
}

/** A `Gemstone`/`JewelleryItem` photo, carrying a fresh signed download
 * URL (never a raw storage key) — see `fetchCertificatePreview`. */
export interface CertificatePreviewPhoto {
  id: string;
  url: string;
  originalFilename: string;
}

export interface CertificatePreviewSubject {
  kind: "GEMSTONE" | "JEWELLERY";
  number: string;
  label: string;
  photos: CertificatePreviewPhoto[];
}

/** Backs the certificate "Preview" screen — the certificate itself plus
 * its subject's identifying number and photos. `subject` is `null` only
 * if the certificate somehow has neither a gemstoneId nor a
 * jewelleryItemId, which the create form never allows. */
export interface CertificatePreviewResponse {
  certificate: Certificate;
  subject: CertificatePreviewSubject | null;
  /** The laboratory's own signature image, ISSUED certificates only
   * (null for a DRAFT, or if this laboratory hasn't uploaded one yet —
   * never another laboratory's image). */
  signatureUrl: string | null;
  /** The certificate in the laboratory's own designs: for a draft the ones
   * in use now, for an issued certificate the ones it was issued in. */
  styles: StyledCertificate[];
}

/** One of the laboratory's own designs filled in for one certificate. */
export interface StyledCertificate {
  /** `STYLE_...`, as recorded in the print history. */
  key: string;
  versionId: string;
  name: string;
  version: number;
  layout: LaidOutStyle;
  /** Short-lived address of every picture the layout names. */
  pictures: Record<string, string>;
}

/** Worked out by the API (certificate-style/style-layout.ts): every line of
 * text with its final size and place, in mm. The app only draws it. */
export interface LaidOutStyle {
  widthMm: number;
  heightMm: number;
  pages: Array<{ background: string | null; items: LaidOutItem[] }>;
  problems: Array<{
    code: "TOO_LONG" | "UNPRINTABLE";
    elementId: string;
    page: number;
    field: string | null;
    label: string;
    message: string;
  }>;
}

interface LaidOutBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LaidOutItem = LaidOutBox &
  (
    | {
        type: "text";
        lines: string[];
        font: string;
        bold: boolean;
        italic: boolean;
        color: string;
        align: "left" | "center" | "right";
        sizePt: number;
        lineHeightMm: number;
        topMm: number;
        shrunk: boolean;
        tooLong: boolean;
      }
    | { type: "picture"; image: string | null; fit: "contain" | "cover"; round: boolean; what: "photo" | "image" | "signature" }
    | { type: "qr" }
  );

export interface LaboratorySignature {
  id: string;
  url: string;
  originalFilename: string;
  createdAt: string;
}

/** The three selectable printed layouts for a `GEMSTONE_IDENTIFICATION`
 * certificate (GRL's "Sapphire Report" / "Advanced Report" paper designs
 * plus the "PVC Card" credit-card-sized physical card, same underlying
 * data — docs/certificate-engine.md). Every other certificate type has
 * exactly one fixed layout, so this choice never applies to them. */
export type GemstoneReportLayout = "SAPPHIRE" | "ADVANCED" | "PVC_CARD";

/** Fields unique to the Advanced Report layout — GRL Rating, appraisal,
 * and the named signatory. Everything else in
 * `CERTIFICATE_FIELDS_BY_TYPE.GEMSTONE_IDENTIFICATION` is shared by both
 * the Sapphire Report and the Advanced Report layouts. */
export const ADVANCED_REPORT_ONLY_FIELD_KEYS = new Set([
  "grlRating",
  "ratingLabel",
  "appraisedValue",
  "appraisedValueCurrency",
  "authorizedBy",
]);

export function certificateBadgeClass(status: CertificateStatus): string {
  if (status === "ISSUED" || status === "AMENDED") return "gl-badge gl-badge-issued";
  if (status === "REVOKED" || status === "SUPERSEDED" || status === "CANCELLED") return "gl-badge gl-badge-revoked";
  return "gl-badge gl-badge-draft";
}

export interface Laboratory {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string | null;
  primaryColor?: string | null;
  country: string;
}

/** Backs the "Find & Reprint" screen — one row per matched certificate,
 * deliberately lighter than `Certificate` (no photos, no raw `data`):
 * a search result list only ever needs enough to recognise the right
 * certificate and open it. */
export interface CertificateSearchResult {
  id: string;
  certificateNumber: string | null;
  type: CertificateType;
  status: CertificateStatus;
  issuedAt: string | null;
  createdAt: string;
  subjectSummary: string;
}

export interface CertificateSearchResponse {
  exactMatch: CertificateSearchResult | null;
  matches: CertificateSearchResult[];
}

/** One row of a certificate's print history ("Printed N times · last on
 * <date> by <name>") — shown on both the Find & Reprint result and the
 * Preview screen's header for an ISSUED certificate. */
export interface CertificatePrintEventSummary {
  id: string;
  layouts: string[];
  includedTerms: boolean;
  createdAt: string;
  userName: string;
}

export interface CertificatePrintHistory {
  count: number;
  lastPrintedAt: string | null;
  events: CertificatePrintEventSummary[];
}

/** The Issued Certificates list's own workflow stage — Issued and Printed
 * are both derived server-side (from Certificate.issuedAt and
 * CertificatePrintEvent respectively), Checked/Dispatched come from the
 * append-only CertificateHandlingEvent log. Strictly forward-only: the
 * backend rejects skipping or reversing a stage. */
export type IssuedCertificateStage = "ISSUED" | "PRINTED" | "CHECKED" | "DISPATCHED";

export const ISSUED_CERTIFICATE_STAGE_LABELS: Record<IssuedCertificateStage, string> = {
  ISSUED: "Issued",
  PRINTED: "Printed",
  CHECKED: "Checked",
  DISPATCHED: "Dispatched",
};

export type CertificateHandlingEventType = "CHECKED" | "DISPATCHED" | "PROBLEM_REPORTED";

export interface CertificateHandlingEvent {
  id: string;
  type: CertificateHandlingEventType;
  note: string | null;
  createdAt: string;
  user: { id: string; fullName: string } | null;
}

export interface IssuedCertificateRow {
  id: string;
  certificateNumber: string | null;
  type: CertificateType;
  status: CertificateStatus;
  issuedAt: string | null;
  subjectSummary: string;
  printCount: number;
  lastPrintedAt: string | null;
  handlingEvents: CertificateHandlingEvent[];
  stage: IssuedCertificateStage;
  /** The newest PROBLEM_REPORTED event, when it's more recent than the
   * newest CHECKED event (i.e. nobody has looked at the certificate again
   * since) — independent of `stage`: a problem reported after DISPATCHED
   * still shows here without the stage moving. Null once a Check closes it. */
  openProblem: CertificateHandlingEvent | null;
}

export interface IssuedCertificateListResponse {
  certificates: IssuedCertificateRow[];
  /** True when the unfiltered (no search) list was capped at the newest
   * 200 issued certificates — a search (`q`) is never capped. */
  truncated: boolean;
  total: number;
}

/* ---------- Partner API v1 (docs/partner-api.md) ---------- */

export type PartnerScope =
  | "partner:ping"
  | "partner:certificates:read"
  | "partner:submissions:write"
  | "partner:submissions:read";

/** A partner credential as the list shows it. The key itself is never in
 * here — only `keyPrefix`, its first few characters. */
export interface PartnerCredential {
  id: string;
  name: string;
  keyPrefix: string;
  /** The partner this key belongs to. A key and its replacements share one
   * group; certification requests are only visible inside it. */
  partnerGroupId: string;
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** The one response that carries the raw key: the answer to issuing it. */
export interface IssuedPartnerCredential extends PartnerCredential {
  rawKey: string;
}

export type PartnerSubmissionStatus = "REQUESTED" | "RECEIVED" | "CERTIFIED" | "REJECTED" | "CANCELLED";

export interface PartnerSubmissionDeclared {
  species: string | null;
  variety: string | null;
  weightCarats: string | null;
  color: string | null;
  shape: string | null;
}

/** A certification request sent by a partner system, as staff see it. */
export interface PartnerSubmission {
  id: string;
  externalReference: string;
  status: PartnerSubmissionStatus;
  itemKind: "GEMSTONE" | "JEWELLERY";
  requestedCertificateType: CertificateType;
  description: string;
  declared: PartnerSubmissionDeclared;
  notes: string | null;
  rejectionReason: string | null;
  /** The key that sent the request. */
  partnerCredential: { id: string; name: string };
  /** The partner (key group) it belongs to. */
  partner: { groupId: string; name: string };
  sample: {
    id: string;
    sampleNumber: string;
    status: string;
    gemstones: { id: string; gemstoneNumber: string }[];
    jewelleryItems: { id: string; jewelleryNumber: string }[];
  } | null;
  certificates: { id: string; certificateNumber: string | null; status: CertificateStatus; type: CertificateType }[];
  createdAt: string;
  updatedAt: string;
}

export interface AcceptPartnerSubmissionInput {
  existingSampleId?: string;
  sampleDescription?: string;
  customerId?: string;
  recordReceived?: boolean;
  gemstone?: { species: string; variety?: string; color?: string; shape?: string; weightCarats?: number };
  jewellery?: { description: string; itemType?: string; metalType?: string; grossWeightGrams?: number };
}

/* ---------- Plan allowance (docs/subscription-plans.md) ---------- */

export interface CertificateAllowance {
  plan: { tier: string; name: string };
  state: "NO_LIMIT" | "OK" | "NEARLY_USED" | "USED_UP" | "STOPPED" | "NOT_STARTED";
  /** null = no limit. */
  limit: number | null;
  used: number;
  remaining: number | null;
  /** Signed up online and not checked by us yet: nothing can be issued. */
  awaitingApproval: boolean;
  /** Left in a starter pack; used only when the plan allows no more. */
  packRemaining: number;
  periodStart: string;
  renewsAt: string;
  timeZone: string;
}
