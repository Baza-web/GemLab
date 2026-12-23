import {
  ADVANCED_REPORT_ONLY_FIELD_KEYS,
  CERTIFICATE_FIELDS_BY_TYPE,
  CERTIFICATE_TYPE_LABELS,
  type Certificate,
  type CertificateFieldSpec,
  type CertificatePreviewSubject,
  type GemstoneReportLayout,
  type Laboratory,
} from "../../../../lib/types";
import { QrCode } from "../QrCode";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** Known units for a handful of numeric fields, purely cosmetic — the
 * stored `data` value itself is never changed. */
const UNIT_SUFFIX_BY_KEY: Record<string, string> = {
  weightCarats: " ct",
  caratWeight: " ct",
  grossWeightGrams: " g",
  grlRating: "%",
};

function formatFieldValue(field: CertificateFieldSpec, value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  const suffix = field.type === "number" ? UNIT_SUFFIX_BY_KEY[field.key] ?? "" : "";
  return `${value}${suffix}`;
}

function FieldsTable({ fields, data }: { fields: CertificateFieldSpec[]; data: Record<string, unknown> }) {
  const rows = fields.filter((f) => data[f.key] !== undefined && data[f.key] !== null && data[f.key] !== "");
  if (rows.length === 0) {
    return <p className="cert-doc-label">No fields entered yet.</p>;
  }
  return (
    <table className="cert-doc-fields">
      <tbody>
        {rows.map((f) => (
          <tr key={f.key}>
            <td>{f.label}</td>
            <td>{formatFieldValue(f, data[f.key])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AppraisedValueRow({ data }: { data: Record<string, unknown> }) {
  if (data.appraisedValue === undefined || data.appraisedValue === null || data.appraisedValue === "") return null;
  const currency = typeof data.appraisedValueCurrency === "string" ? data.appraisedValueCurrency : "";
  return (
    <table className="cert-doc-fields">
      <tbody>
        <tr>
          <td>Appraised value</td>
          <td>
            {currency} {String(data.appraisedValue)}
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function PhotoGallery({ photos }: { photos: CertificatePreviewSubject["photos"] }) {
  if (photos.length === 0) return null;
  return (
    <div className="cert-doc-photos">
      {photos.map((photo) => (
        <div className="cert-doc-photo" key={photo.id}>
          {/* eslint-disable-next-line @next/next/no-img-element -- signed S3 URL, no next/image remote-pattern config for it */}
          <img src={photo.url} alt={photo.originalFilename} />
        </div>
      ))}
    </div>
  );
}

function statusBadgeClass(status: Certificate["status"]): string {
  if (status === "DRAFT" || status === "PENDING_APPROVAL") return "cert-doc-badge cert-doc-badge-draft";
  if (status === "REVOKED" || status === "SUPERSEDED" || status === "CANCELLED") {
    return "cert-doc-badge cert-doc-badge-revoked";
  }
  return "cert-doc-badge";
}

const TERMS_AND_LIMITATIONS = [
  "This report describes the subject article examined and is an expression of opinion by the issuing laboratory. It is not a guarantee, valuation, or appraisal of monetary worth, and it does not constitute a warranty against loss or damage.",
  "Any treatment disclosure reflects findings available using the methods and equipment applied at the time of examination. Detection of all possible treatments cannot be guaranteed, as new techniques and materials continue to be developed.",
  "This certificate is void if altered in any way. Its authenticity should always be confirmed against the live record at the verification link below — a photograph or printed copy of this document, by itself, proves nothing.",
  "The laboratory accepts no liability to any party for actions taken, or losses incurred, in reliance upon this report beyond the original client relationship under which it was issued.",
];

function TermsAndLimitations() {
  return (
    <div className="cert-doc-terms">
      <p style={{ fontWeight: 700, color: "var(--cert-ink)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
        Terms &amp; Limitations
      </p>
      {TERMS_AND_LIMITATIONS.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

function QrAndSignature({
  certificate,
  verifyUrl,
}: {
  certificate: Certificate;
  verifyUrl: string | null;
}) {
  const isIssued = Boolean(certificate.qrIdentifier);
  return (
    <div className="cert-doc-footer">
      <div className="cert-doc-qr-block">
        <div className="cert-doc-qr-wrap">
          <QrCode value={verifyUrl ?? "PREVIEW-NOT-ISSUED"} size={84} />
          {!isIssued && (
            <div className="cert-doc-qr-watermark">
              <span>Preview — not issued</span>
            </div>
          )}
        </div>
        <div className="cert-doc-verify-url">
          {isIssued
            ? verifyUrl
            : "A real, scannable QR code is generated automatically once this certificate is issued."}
        </div>
      </div>

      <div className="cert-doc-signature">
        <div className="cert-doc-signature-line" />
        <div className="cert-doc-signature-name">
          {typeof certificate.data.authorizedBy === "string" && certificate.data.authorizedBy
            ? certificate.data.authorizedBy
            : "Authorized Signatory"}
        </div>
        <div className="cert-doc-signature-role">Gem Research Laboratory</div>
      </div>
    </div>
  );
}

function CertificateHeader({
  laboratory,
  certificate,
  titleOverride,
}: {
  laboratory: Laboratory | null;
  certificate: Certificate;
  titleOverride?: string;
}) {
  return (
    <>
      <div className="cert-doc-header">
        <div className="cert-doc-brand">
          {laboratory?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={laboratory.logoUrl} alt={`${laboratory.name} logo`} className="cert-doc-logo" />
          ) : null}
          <div>
            <div className="cert-doc-labname">{laboratory?.name ?? "Laboratory"}</div>
            <div className="cert-doc-labsub">Gemological &amp; Jewellery Testing Laboratory</div>
          </div>
        </div>
        <span className={statusBadgeClass(certificate.status)}>{certificate.status}</span>
      </div>

      <div className="cert-doc-title-block">
        <h1 className="cert-doc-title">{titleOverride ?? CERTIFICATE_TYPE_LABELS[certificate.type]}</h1>
        <div className="cert-doc-title-sub">
          {certificate.certificateNumber ?? "Certificate number allocated upon issuance"}
        </div>
      </div>
    </>
  );
}

function MetaRow({ certificate, subject }: { certificate: Certificate; subject: CertificatePreviewSubject | null }) {
  return (
    <div className="cert-doc-meta-row">
      <div className="cert-doc-meta-item">
        <span className="cert-doc-label">Subject reference</span>
        <span className="cert-doc-value">{subject?.number ?? "—"}</span>
      </div>
      <div className="cert-doc-meta-item">
        <span className="cert-doc-label">Issue date</span>
        <span className="cert-doc-value">
          {certificate.issuedAt ? new Date(certificate.issuedAt).toLocaleDateString() : "Not yet issued"}
        </span>
      </div>
    </div>
  );
}

export function CertificateDocument({
  certificate,
  subject,
  laboratory,
  gemstoneLayout,
}: {
  certificate: Certificate;
  subject: CertificatePreviewSubject | null;
  laboratory: Laboratory | null;
  /** Only meaningful for GEMSTONE_IDENTIFICATION — ignored for every other
   * (single fixed layout) certificate type. */
  gemstoneLayout: GemstoneReportLayout;
}) {
  const data = certificate.data as Record<string, unknown>;
  const verifyUrl = certificate.qrIdentifier ? `${SITE_URL}/verify/qr/${certificate.qrIdentifier.qrCode}` : null;

  const allGemstoneFields = CERTIFICATE_FIELDS_BY_TYPE.GEMSTONE_IDENTIFICATION;
  const sapphireFields = allGemstoneFields.filter((f) => !ADVANCED_REPORT_ONLY_FIELD_KEYS.has(f.key));
  const advancedOnlyFields = allGemstoneFields.filter((f) => ADVANCED_REPORT_ONLY_FIELD_KEYS.has(f.key) && f.key !== "appraisedValue" && f.key !== "appraisedValueCurrency");

  let body: React.ReactNode;
  let titleOverride: string | undefined;

  if (certificate.type === "GEMSTONE_IDENTIFICATION") {
    titleOverride = gemstoneLayout === "ADVANCED" ? "Advanced Report" : "Sapphire Report";
    body = (
      <>
        <div className="cert-doc-section-title">Identification &amp; Description</div>
        <FieldsTable fields={sapphireFields} data={data} />
        <PhotoGallery photos={subject?.photos ?? []} />
        {gemstoneLayout === "ADVANCED" && (
          <>
            <div className="cert-doc-section-title">Quality Assessment &amp; Appraisal</div>
            <FieldsTable fields={advancedOnlyFields} data={data} />
            <AppraisedValueRow data={data} />
          </>
        )}
      </>
    );
  } else {
    const fields = CERTIFICATE_FIELDS_BY_TYPE[certificate.type];
    const sectionTitle =
      certificate.type === "DIAMOND_GRADING"
        ? "The 4Cs & Measurements"
        : certificate.type === "COLORED_STONE_ORIGIN"
          ? "Origin Opinion"
          : certificate.type === "JEWELLERY_APPRAISAL"
            ? "Appraisal Details"
            : "Pearl Identification";
    body = (
      <>
        <div className="cert-doc-section-title">{sectionTitle}</div>
        <FieldsTable fields={fields} data={data} />
        {certificate.type === "JEWELLERY_APPRAISAL" && <AppraisedValueRow data={data} />}
        <PhotoGallery photos={subject?.photos ?? []} />
      </>
    );
  }

  return (
    <div className="cert-doc">
      <div className="cert-doc-frame">
        <CertificateHeader laboratory={laboratory} certificate={certificate} titleOverride={titleOverride} />
        <MetaRow certificate={certificate} subject={subject} />
        {body}
        {certificate.type === "GEMSTONE_IDENTIFICATION" && <TermsAndLimitations />}
        <QrAndSignature certificate={certificate} verifyUrl={verifyUrl} />
      </div>
    </div>
  );
}
