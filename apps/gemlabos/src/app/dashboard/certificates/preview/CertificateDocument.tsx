"use client";

import { useState } from "react";
import {
  CERTIFICATE_FIELDS_BY_TYPE,
  CERTIFICATE_TYPE_LABELS,
  type Certificate,
  type CertificateFieldSpec,
  type CertificatePreviewSubject,
  type GemstoneReportLayout,
  type Laboratory,
} from "../../../../lib/types";
import { QrCode } from "../QrCode";
import { AdvancedReportSheet, SapphireReportSheet, TermsSheet } from "./GrlReportSheets";
import { isGrlLaboratory } from "./grlBranding";
import { GRL_PAPER_LAYOUTS } from "./layouts";
import { PvcCard } from "./PvcCard";
import { RevokedWatermark } from "./RevokedWatermark";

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

function GalleryPhoto({ photo }: { photo: CertificatePreviewSubject["photos"][number] }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null; // never a broken-image icon on a printable document
  return (
    <div className="cert-doc-photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- signed S3 URL, no next/image remote-pattern config for it */}
      <img src={photo.url} alt={photo.originalFilename} onError={() => setFailed(true)} />
    </div>
  );
}

function PhotoGallery({ photos }: { photos: CertificatePreviewSubject["photos"] }) {
  if (photos.length === 0) return null;
  return (
    <div className="cert-doc-photos">
      {photos.map((photo) => (
        <GalleryPhoto photo={photo} key={photo.id} />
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

function QrAndSignature({
  certificate,
  laboratory,
  verifyUrl,
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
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
        <div className="cert-doc-signature-role">{laboratory?.name ?? ""}</div>
      </div>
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

export function CertificateDocument({
  certificate,
  subject,
  laboratory,
  selectedLayouts,
  includeTerms = true,
  bleed = false,
  signatureUrl,
  onCardFieldsOverflowing,
  onPhotoStatusChange,
  photoRetryToken,
}: {
  certificate: Certificate;
  subject: CertificatePreviewSubject | null;
  laboratory: Laboratory | null;
  /** Only meaningful for GRL's GEMSTONE_IDENTIFICATION — ignored for every
   * other (single fixed layout) certificate. Any combination, in any
   * number: the Owner picks "1 and 2", "3 and 2", etc. */
  selectedLayouts: GemstoneReportLayout[];
  /** Paper reports only: append the Terms & Limitation page after
   * whichever paper report(s) are ticked. Default on. */
  includeTerms?: boolean;
  /** PVC Card only: include 3mm bleed in the print output. */
  bleed?: boolean;
  /** PVC Card only: the lab's gemmologist signature image (ISSUED
   * certificates only — the preview API never returns one for a DRAFT).
   * `undefined` renders an empty slot, same as before a signature was
   * ever configured. */
  signatureUrl?: string;
  /** PVC Card only: field labels that still don't fit the card even
   * shrunk to the floor size and wrapped — lets the preview toolbar warn
   * staff before they print rather than the value ever being cut off. */
  onCardFieldsOverflowing?: (labels: string[]) => void;
  /** The stone photo (any layout) exists but failed to load — a
   * different, print-blocking state from "no photo on this certificate"
   * (which stays printable). Reported up so the toolbar can warn staff
   * and hold the Print button until it's retried successfully. */
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  /** Bumped by the toolbar's Retry button. */
  photoRetryToken?: number;
}) {
  const data = certificate.data as Record<string, unknown>;
  const verifyUrl = certificate.qrIdentifier ? `${SITE_URL}/verify/qr/${certificate.qrIdentifier.qrCode}` : null;
  const heroPhoto = subject?.photos?.[0];
  const revoked = certificate.status === "REVOKED";

  // These reports and the card are GRL's own designs, with its name, its
  // gemmologist and its accreditations. Every other laboratory gets the plain
  // certificate below, or its own design (StylePages.tsx).
  if (certificate.type === "GEMSTONE_IDENTIFICATION" && isGrlLaboratory(laboratory)) {
    const reportNumber = certificate.certificateNumber ?? "Allocated upon issuance";
    const date = certificate.issuedAt ? formatLongDate(certificate.issuedAt) : formatLongDate(certificate.createdAt);
    const reference = typeof data.referenceNumber === "string" && data.referenceNumber ? data.referenceNumber : "—";

    const tickedPaper = GRL_PAPER_LAYOUTS.filter((s) => selectedLayouts.includes(s.key));
    const cardTicked = selectedLayouts.includes("PVC_CARD");
    const showTerms = includeTerms && tickedPaper.length > 0;

    return (
      <>
        {tickedPaper.length > 0 || showTerms ? (
          <div data-print-job-scope="paper">
            <div className="grl-sheet-stack">
              {tickedPaper.map((sheet, i) => (
                <div key={sheet.key} className="grl-sheet-group">
                  <div className="grl-sheet-heading">
                    {i + 1} {sheet.displayName} —{" "}
                    {sheet.key === "SAPPHIRE" ? "A4" : `${sheet.pageSizeMm[0]} × ${sheet.pageSizeMm[1]} mm`}
                  </div>
                  <div className={`grl-sheet-wrap grl-sheet-wrap-${sheet.key.toLowerCase()}`}>
                    {sheet.key === "SAPPHIRE" ? (
                      <SapphireReportSheet
                        certificate={certificate}
                        laboratory={laboratory}
                        data={data}
                        heroPhoto={heroPhoto}
                        verifyUrl={verifyUrl}
                        reportNumber={reportNumber}
                        date={date}
                        reference={reference}
                        signatureUrl={certificate.qrIdentifier ? signatureUrl : undefined}
                        onPhotoStatusChange={onPhotoStatusChange}
                        photoRetryToken={photoRetryToken}
                        revoked={revoked}
                      />
                    ) : (
                      <AdvancedReportSheet
                        certificate={certificate}
                        laboratory={laboratory}
                        data={data}
                        heroPhoto={heroPhoto}
                        verifyUrl={verifyUrl}
                        date={date}
                        signatureUrl={certificate.qrIdentifier ? signatureUrl : undefined}
                        onPhotoStatusChange={onPhotoStatusChange}
                        photoRetryToken={photoRetryToken}
                        revoked={revoked}
                      />
                    )}
                  </div>
                </div>
              ))}
              {showTerms && (
                <div className="grl-sheet-group">
                  <div className="grl-sheet-heading">Terms &amp; Limitation — A4 landscape</div>
                  <div className="grl-sheet-wrap grl-sheet-wrap-terms">
                    <TermsSheet laboratory={laboratory} revoked={revoked} />
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}
        {cardTicked && (
          <div data-print-job-scope="card">
            <div className="grl-sheet-heading">
              3 PVC Card — 85.6 × 53.98 mm, front and back (shown enlarged — true size is credit-card sized)
            </div>
            <PvcCard
              certificate={certificate}
              laboratory={laboratory}
              heroPhoto={heroPhoto}
              verifyUrl={verifyUrl}
              signatureUrl={certificate.qrIdentifier ? signatureUrl : undefined}
              bleed={bleed}
              onOverflowingFields={onCardFieldsOverflowing}
              onPhotoStatusChange={onPhotoStatusChange}
              photoRetryToken={photoRetryToken}
              revoked={revoked}
            />
          </div>
        )}
      </>
    );
  }

  // The plain certificate: one fixed layout per type, in the laboratory's name.
  const fields = CERTIFICATE_FIELDS_BY_TYPE[certificate.type];
  const sectionTitle =
    certificate.type === "DIAMOND_GRADING"
      ? "The 4Cs & Measurements"
      : certificate.type === "COLORED_STONE_ORIGIN"
        ? "Origin Opinion"
        : certificate.type === "JEWELLERY_APPRAISAL"
          ? "Appraisal Details"
          : certificate.type === "GEMSTONE_IDENTIFICATION"
            ? "Identification"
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
        {certificate.status === "REVOKED" && <RevokedWatermark size="generic" />}
        <CertificateHeader laboratory={laboratory} certificate={certificate} />
        <MetaRow certificate={certificate} subject={subject} />
        {body}
        <QrAndSignature certificate={certificate} laboratory={laboratory} verifyUrl={verifyUrl} />
      </div>
    </div>
  );
}
