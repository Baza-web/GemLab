import {
  ADVANCED_REPORT_ONLY_FIELD_KEYS,
  CERTIFICATE_FIELDS_BY_TYPE,
  CERTIFICATE_TYPE_LABELS,
  type Certificate,
  type CertificateFieldSpec,
  type CertificatePreviewPhoto,
  type CertificatePreviewSubject,
  type GemstoneReportLayout,
  type Laboratory,
} from "../../../../lib/types";
import { QrCode } from "../QrCode";
import { getGemstoneComments, getGemstoneValue, getGemstoneWeight } from "./gemstoneFieldFormat";
import { GRL_ASSETS, GRL_CONTACT, GRL_LAB_SIGNATORY, isGrlLaboratory } from "./grlBranding";
import { PvcCard } from "./PvcCard";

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

function formatLongDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** "M. ZAROOK HANIFFA, Former member of Local Government, 25 year
 * experienced Sapphire Expert" -> 3 wrapped lines, same as the real
 * Advanced Report's per-certificate signatory block. A plain name with no
 * commas just renders as one line. */
function splitSignatoryLines(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim()) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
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

/** The Sapphire/Advanced Report layouts show exactly one representational
 * photo of the subject, centered, with a fixed disclaimer caption that
 * appears on the real document regardless of whether a real photo was
 * attached yet. */
function GemstoneHeroPhoto({ photo }: { photo: CertificatePreviewPhoto | undefined }) {
  return (
    <div className="cert-doc-hero">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed S3 URL
        <img src={photo.url} alt={photo.originalFilename} className="cert-doc-hero-img" />
      ) : (
        <div className="cert-doc-hero-placeholder" aria-hidden="true">
          No photo on file
        </div>
      )}
      <p className="cert-doc-hero-caption">
        This photo is for representational purpose only.
        <br />
        Size and/ or the color of the gemstone may vary from original.
      </p>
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

/** GRL's real reverse page: a white "Terms & Limitation" half beside a
 * solid red, abstract-line-patterned half carrying the logo and a large
 * rotated "GEMSTONE REPORT" wordmark. Printed as a literal second page
 * (page-break-before, see globals.css) right after the Sapphire/Advanced
 * Report page — never shown for the other 4 (single fixed layout)
 * certificate types. No certificate-specific data: identical on every
 * Sapphire/Advanced Report GRL issues. */
function TermsLimitationPage({ laboratory }: { laboratory: Laboratory | null }) {
  const grl = isGrlLaboratory(laboratory);
  return (
    <div className="cert-doc cert-doc-terms-page">
      <div className="cert-doc-bifold">
        <div className="cert-doc-bifold-left">
          <div className="cert-doc-terms-heading">Terms &amp; Limitation</div>
          {TERMS_AND_LIMITATIONS.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        <div className="cert-doc-bifold-right">
          <svg
            className="cert-doc-bifold-lines"
            viewBox="0 0 400 560"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <line x1="-40" y1="60" x2="300" y2="-40" />
            <line x1="-40" y1="220" x2="440" y2="20" />
            <line x1="0" y1="420" x2="440" y2="160" />
            <line x1="-20" y1="580" x2="420" y2="300" />
            <line x1="140" y1="600" x2="440" y2="440" />
            <line x1="300" y1="600" x2="440" y2="520" />
          </svg>
          {grl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={GRL_ASSETS.logoOnRed} alt={`${laboratory?.name} logo`} className="cert-doc-bifold-logo" />
          )}
          <div className="cert-doc-bifold-vertical">GEMSTONE REPORT</div>
        </div>
      </div>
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

/** GRL's one fixed lab signatory block — reused, unchanged, on both the
 * Sapphire Report (left/only signature) and the Advanced Report (right of
 * the two signatures). See grlBranding.ts. */
function LabSignatoryBlock() {
  return (
    <div className="cert-doc-signatory">
      <div className="cert-doc-signatory-line" />
      <div className="cert-doc-signatory-title">{GRL_LAB_SIGNATORY.title}</div>
      <div className="cert-doc-signatory-name">{GRL_LAB_SIGNATORY.name}</div>
      <div className="cert-doc-signatory-sub">{GRL_LAB_SIGNATORY.credential}</div>
      <div className="cert-doc-signatory-sub">{GRL_LAB_SIGNATORY.role}</div>
    </div>
  );
}

/** The per-certificate named signatory (e.g. an advanced-report
 * co-signer) — rendered exactly as entered, wrapped onto its own lines on
 * commas, same as GRL's real document. Falls back to a blank signature
 * line when no `authorizedBy` value was entered yet. */
function NamedSignatoryBlock({ authorizedBy }: { authorizedBy: unknown }) {
  const lines = splitSignatoryLines(authorizedBy);
  return (
    <div className="cert-doc-signatory">
      <div className="cert-doc-signatory-line" />
      {lines.length > 0 ? (
        lines.map((line, i) => (
          <div key={i} className={i === 0 ? "cert-doc-signatory-name" : "cert-doc-signatory-sub"}>
            {line}
          </div>
        ))
      ) : (
        <div className="cert-doc-signatory-sub">Named signatory</div>
      )}
    </div>
  );
}

function CertFooterBrand({ laboratory }: { laboratory: Laboratory | null }) {
  if (!isGrlLaboratory(laboratory)) return null;
  return (
    <div className="cert-doc-brand-footer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={GRL_ASSETS.accreditationBadges} alt="Accreditation memberships" className="cert-doc-badges-row" />
      <p className="cert-doc-address-line">
        {GRL_CONTACT.addressLine} | Mob : {GRL_CONTACT.mobile} | Tel : {GRL_CONTACT.tel} | Email : {GRL_CONTACT.email}
      </p>
    </div>
  );
}

function DottedRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="cert-doc-dotted-row">
      <span className="cert-doc-dotted-label">{label}</span>
      <span className="cert-doc-dotted-leader" aria-hidden="true" />
      <span className="cert-doc-dotted-value">{value}</span>
    </div>
  );
}

function SapphireFieldBlocks({ data }: { data: Record<string, unknown> }) {
  return (
    <div className="cert-doc-dotted-blocks">
      <div className="cert-doc-dotted-block">
        <DottedRow label="Item" value={getGemstoneValue(data, "itemDescription", "A loose faceted gemstone")} />
        <DottedRow label="Weight" value={getGemstoneWeight(data)} />
        <DottedRow label="Dimension" value={getGemstoneValue(data, "dimensionsMm")} />
      </div>
      <div className="cert-doc-dotted-block">
        <DottedRow label="Shape" value={getGemstoneValue(data, "shape")} />
        <DottedRow label="Cut" value={getGemstoneValue(data, "cut")} />
        <DottedRow label="Color" value={getGemstoneValue(data, "color")} />
        <DottedRow label="Transparency" value={getGemstoneValue(data, "transparency")} />
      </div>
      <div className="cert-doc-dotted-block">
        <DottedRow label="Species" value={getGemstoneValue(data, "species")} />
        <DottedRow label="Variety" value={getGemstoneValue(data, "variety")} />
        <DottedRow label="Origin" value={getGemstoneValue(data, "origin")} />
        <DottedRow label="Comments" value={getGemstoneComments(data)} />
      </div>
    </div>
  );
}

function ReportMetaColumns({
  reportNumber,
  date,
  reference,
}: {
  reportNumber: string;
  date: string;
  reference: string;
}) {
  return (
    <div className="cert-doc-meta-columns">
      <div className="cert-doc-meta-col">
        <div className="cert-doc-meta-col-label">Report Number</div>
        <div className="cert-doc-meta-col-value">{reportNumber}</div>
      </div>
      <div className="cert-doc-meta-col">
        <div className="cert-doc-meta-col-label">Date</div>
        <div className="cert-doc-meta-col-value">{date}</div>
      </div>
      <div className="cert-doc-meta-col">
        <div className="cert-doc-meta-col-label">Reference</div>
        <div className="cert-doc-meta-col-value">{reference}</div>
      </div>
    </div>
  );
}

function RatingDiamond({ rating, label, date }: { rating: unknown; label: unknown; date: string }) {
  const hasRating = rating !== undefined && rating !== null && rating !== "";
  return (
    <div className="cert-doc-rating-wrap">
      <div className="cert-doc-rating-label">GRL Rating</div>
      <div className="cert-doc-diamond">
        <div className="cert-doc-diamond-inner">
          <div className="cert-doc-diamond-value">{hasRating ? `${rating}%` : "—"}</div>
          {typeof label === "string" && label ? <div className="cert-doc-diamond-sub">{label}</div> : null}
        </div>
      </div>
      <div className="cert-doc-rating-date">{date}</div>
    </div>
  );
}

function AdvancedPhotoRow({ photo, variety, weight }: { photo: CertificatePreviewPhoto | undefined; variety: unknown; weight: unknown }) {
  const weightText = weight !== undefined && weight !== null && weight !== "" ? `${weight} ct` : "—";
  return (
    <div className="cert-doc-advanced-photo-row">
      <div className="cert-doc-advanced-side">
        <div className="cert-doc-meta-col-label">Variety</div>
        <div className="cert-doc-meta-col-value">{typeof variety === "string" && variety ? variety : "—"}</div>
      </div>
      <GemstoneHeroPhoto photo={photo} />
      <div className="cert-doc-advanced-side">
        <div className="cert-doc-meta-col-label">Weight</div>
        <div className="cert-doc-meta-col-value">{weightText}</div>
      </div>
    </div>
  );
}

function AppraisedValueBlock({ data }: { data: Record<string, unknown> }) {
  if (data.appraisedValue === undefined || data.appraisedValue === null || data.appraisedValue === "") return null;
  const currency = typeof data.appraisedValueCurrency === "string" ? data.appraisedValueCurrency : "";
  const amount = Number(data.appraisedValue);
  const formatted = Number.isFinite(amount)
    ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : String(data.appraisedValue);
  return (
    <div className="cert-doc-appraised">
      <div className="cert-doc-appraised-amount">
        {currency} {formatted}
      </div>
      <p>The total appraised retail replacement value</p>
      <p className="cert-doc-appraised-note">This valuation is only for insurance purposes</p>
    </div>
  );
}

function CertificateHeader({
  laboratory,
  certificate,
}: {
  laboratory: Laboratory | null;
  certificate: Certificate;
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
        <h1 className="cert-doc-title">{CERTIFICATE_TYPE_LABELS[certificate.type]}</h1>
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

/** GRL's real centered, letter-spaced brand mark + document title — used
 * above both the Sapphire Report and Advanced Report layouts, in place of
 * the generic left-aligned header used by the other 4 (single fixed
 * layout) certificate types, which are left exactly as before. */
function GemstoneReportHeader({
  laboratory,
  certificate,
  title,
  logoSize,
}: {
  laboratory: Laboratory | null;
  certificate: Certificate;
  title: string;
  logoSize: "large" | "small";
}) {
  const grl = isGrlLaboratory(laboratory);
  const logoSrc = grl ? GRL_ASSETS.logoGold : laboratory?.logoUrl ?? null;
  const showCorner = certificate.status !== "ISSUED";
  return (
    <div className="cert-doc-gr-header">
      {showCorner && <span className={`${statusBadgeClass(certificate.status)} cert-doc-status-corner`}>{certificate.status}</span>}
      {logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoSrc}
          alt={`${laboratory?.name ?? "Laboratory"} logo`}
          className={`cert-doc-centered-logo cert-doc-centered-logo-${logoSize}`}
        />
      ) : (
        <div className="cert-doc-labname">{laboratory?.name ?? "Laboratory"}</div>
      )}
    </div>
  );
}

export function CertificateDocument({
  certificate,
  subject,
  laboratory,
  gemstoneLayout,
  bleed = false,
  signatureUrl,
}: {
  certificate: Certificate;
  subject: CertificatePreviewSubject | null;
  laboratory: Laboratory | null;
  /** Only meaningful for GEMSTONE_IDENTIFICATION — ignored for every other
   * (single fixed layout) certificate type. */
  gemstoneLayout: GemstoneReportLayout;
  /** PVC Card only: include 3mm bleed in the print output. */
  bleed?: boolean;
  /** PVC Card only: the lab's gemmologist signature image (ISSUED
   * certificates only — the preview API never returns one for a DRAFT).
   * `undefined` renders an empty slot, same as before a signature was
   * ever configured. */
  signatureUrl?: string;
}) {
  const data = certificate.data as Record<string, unknown>;
  const verifyUrl = certificate.qrIdentifier ? `${SITE_URL}/verify/qr/${certificate.qrIdentifier.qrCode}` : null;
  const heroPhoto = subject?.photos?.[0];

  if (certificate.type === "GEMSTONE_IDENTIFICATION") {
    const reportNumber = certificate.certificateNumber ?? "Allocated upon issuance";
    const date = certificate.issuedAt ? formatLongDate(certificate.issuedAt) : formatLongDate(certificate.createdAt);
    const reference = typeof data.referenceNumber === "string" && data.referenceNumber ? data.referenceNumber : "—";

    if (gemstoneLayout === "PVC_CARD") {
      return (
        <PvcCard
          certificate={certificate}
          laboratory={laboratory}
          heroPhoto={heroPhoto}
          verifyUrl={verifyUrl}
          signatureUrl={certificate.qrIdentifier ? signatureUrl : undefined}
          bleed={bleed}
        />
      );
    }

    const page1 =
      gemstoneLayout === "SAPPHIRE" ? (
        <div className="cert-doc">
          <div className="cert-doc-frame">
            <GemstoneReportHeader laboratory={laboratory} certificate={certificate} title="Sapphire Report" logoSize="large" />
            <GemstoneHeroPhoto photo={heroPhoto} />
            <div className="cert-doc-title-block">
              <h1 className="cert-doc-title cert-doc-title-wide">Sapphire Report</h1>
              <div className="cert-doc-title-rule" />
            </div>
            <ReportMetaColumns reportNumber={reportNumber} date={date} reference={reference} />
            <SapphireFieldBlocks data={data} />
            <p className="cert-doc-see-reverse">See reverse for terms and limitation.</p>
            <div className="cert-doc-sapphire-footer">
              <LabSignatoryBlock />
              <div className="cert-doc-qr-wrap cert-doc-qr-wrap-plain">
                <QrCode value={verifyUrl ?? "PREVIEW-NOT-ISSUED"} size={84} />
                {!certificate.qrIdentifier && (
                  <div className="cert-doc-qr-watermark">
                    <span>Preview — not issued</span>
                  </div>
                )}
              </div>
            </div>
            {!certificate.qrIdentifier && (
              <p className="cert-doc-verify-url cert-doc-verify-url-center">
                A real, scannable QR code is generated automatically once this certificate is issued.
              </p>
            )}
            <CertFooterBrand laboratory={laboratory} />
          </div>
        </div>
      ) : (
        <div className="cert-doc">
          <div className="cert-doc-frame">
            <GemstoneReportHeader laboratory={laboratory} certificate={certificate} title="Advanced Report" logoSize="small" />
            <div className="cert-doc-title-block">
              <h1 className="cert-doc-title cert-doc-title-wide">Advanced Report</h1>
              <div className="cert-doc-title-rule" />
            </div>
            <RatingDiamond rating={data.grlRating} label={data.ratingLabel} date={date} />
            <AdvancedPhotoRow photo={heroPhoto} variety={data.variety} weight={data.weightCarats} />
            <AppraisedValueBlock data={data} />
            <div className="cert-doc-dual-signatures">
              <NamedSignatoryBlock authorizedBy={data.authorizedBy} />
              <LabSignatoryBlock />
            </div>
            <div className="cert-doc-advanced-qr">
              <div className="cert-doc-qr-wrap cert-doc-qr-wrap-plain">
                <QrCode value={verifyUrl ?? "PREVIEW-NOT-ISSUED"} size={84} />
                {!certificate.qrIdentifier && (
                  <div className="cert-doc-qr-watermark">
                    <span>Preview — not issued</span>
                  </div>
                )}
              </div>
              <p className="cert-doc-qr-caption">
                {certificate.qrIdentifier
                  ? "Scan the QR for more information"
                  : "A real, scannable QR code is generated automatically once this certificate is issued."}
              </p>
            </div>
            <CertFooterBrand laboratory={laboratory} />
          </div>
        </div>
      );

    return (
      <>
        {page1}
        <TermsLimitationPage laboratory={laboratory} />
      </>
    );
  }

  // The other 4 certificate types: unchanged single fixed layout per type.
  const fields = CERTIFICATE_FIELDS_BY_TYPE[certificate.type];
  const sectionTitle =
    certificate.type === "DIAMOND_GRADING"
      ? "The 4Cs & Measurements"
      : certificate.type === "COLORED_STONE_ORIGIN"
        ? "Origin Opinion"
        : certificate.type === "JEWELLERY_APPRAISAL"
          ? "Appraisal Details"
          : "Pearl Identification";
  const body = (
    <>
      <div className="cert-doc-section-title">{sectionTitle}</div>
      <FieldsTable fields={fields} data={data} />
      {certificate.type === "JEWELLERY_APPRAISAL" && <AppraisedValueRow data={data} />}
      <PhotoGallery photos={subject?.photos ?? []} />
    </>
  );

  return (
    <div className="cert-doc">
      <div className="cert-doc-frame">
        <CertificateHeader laboratory={laboratory} certificate={certificate} />
        <MetaRow certificate={certificate} subject={subject} />
        {body}
        <QrAndSignature certificate={certificate} verifyUrl={verifyUrl} />
      </div>
    </div>
  );
}
