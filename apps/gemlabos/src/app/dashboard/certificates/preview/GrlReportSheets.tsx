"use client";

import { Fragment, useEffect, useState } from "react";
import type { Certificate, CertificatePreviewPhoto, Laboratory } from "../../../../lib/types";
import { RevokedWatermark } from "./RevokedWatermark";
import { QrCode } from "../QrCode";
import { getGemstoneComments, getGemstoneValue, getGemstoneWeight } from "./gemstoneFieldFormat";
import {
  GRL_ADDRESS_LINE,
  GRL_ASSETS,
  GRL_CONTACT,
  GRL_GEMMOLOGIST_LINES,
  GRL_TERMS,
  isGrlLaboratory,
} from "./grlBranding";

/**
 * GRL's 3 paper certificates, measured and ported from the lab's own real
 * documents (docs/reference-certificates/report-design/reports.mjs) rather
 * than redesigned — positions, fonts (Times New Roman stack) and page
 * sizes are a close port of that file's `css`/`sapphire()`/`advanced()`/
 * `terms()`. Class names below are the `grl-*`-prefixed equivalent of that
 * file's plain class names (renamed only to avoid colliding with the
 * app's other global styles) — see the matching ".grl-*" CSS block in
 * globals.css.
 */

function linesOf(text: string): (string | JSX.Element)[] {
  return text.split("\n").map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {line}
    </Fragment>
  ));
}

/** The subject photo, or an explicit "no photo" state — a certificate
 * genuinely without a photo used to render nothing at all here: on
 * screen that reads as a layout bug (an unexplained blank gap), not as
 * "there is deliberately no photo". The placeholder note only ever shows
 * on screen (data-print-hide) — the printed certificate simply leaves
 * the space blank, same as the reference layout without a photo, rather
 * than printing an apologetic caption onto an official document. */
function PhotoSlot({
  heroPhoto,
  note,
  onPhotoStatusChange,
  retryToken,
}: {
  heroPhoto: CertificatePreviewPhoto | undefined;
  note?: boolean;
  /** A photo exists but failed to load is a different, print-blocking
   * state from "no photo on this certificate" (which stays printable) —
   * reported up so the toolbar can warn staff and hold the Print button. */
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  /** Bumped by the toolbar's Retry button to force a fresh request for
   * the same URL (remounts the <img> via `key`). */
  retryToken?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [heroPhoto?.url, retryToken]);

  if (heroPhoto) {
    if (failed) {
      // Never render the browser's broken-image icon or alt text on a
      // document that might get printed — the toolbar banner (driven by
      // onPhotoStatusChange) is the only visible error surface.
      return null;
    }
    return (
      <>
        <div className="grl-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={retryToken}
            src={heroPhoto.url}
            alt={heroPhoto.originalFilename}
            onLoad={() => onPhotoStatusChange?.("loaded")}
            onError={() => {
              setFailed(true);
              onPhotoStatusChange?.("error");
            }}
          />
        </div>
        {note && (
          <div className="grl-photonote">
            This photo is for representational purpose only.
            <br />
            Size and/ or the color of the gemstone may vary from original.
          </div>
        )}
      </>
    );
  }
  return (
    <div className="grl-photo grl-photo-empty" data-print-hide="true">
      <span>No photo on this certificate</span>
    </div>
  );
}

/** Faint cream discs behind the text — purely decorative, same coordinate
 * data as the reference (converted from its reference-image pixel scale
 * to mm once, here, rather than at render time). */
function Bubbles({ w, h, points }: { w: number; h: number; points: [number, number, number][] }) {
  return (
    <svg className="grl-bubbles" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      {points.map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill="#fcfaf0" />
      ))}
    </svg>
  );
}

const SAPPHIRE_SCALE = 0.21; // mm per px of the reference's 1000px-wide image
const SAPPHIRE_BUBBLES: [number, number, number][] = (
  [
    [310, 484, 32], [440, 484, 45], [565, 484, 45], [693, 484, 32],
    [118, 596, 20], [250, 596, 38], [372, 596, 45], [500, 596, 55], [628, 596, 45], [755, 596, 38], [884, 596, 17],
    [310, 700, 45], [437, 700, 38], [565, 700, 38], [693, 700, 45],
    [372, 830, 30], [500, 830, 50], [628, 830, 30],
    [305, 935, 15], [420, 935, 45], [580, 935, 45], [695, 935, 15],
    [500, 1050, 40], [635, 1045, 10], [435, 1130, 10], [585, 1127, 10],
  ] as [number, number, number][]
).map(([x, y, r]) => [x * SAPPHIRE_SCALE, y * SAPPHIRE_SCALE, r * SAPPHIRE_SCALE]);

const ADVANCED_SCALE = 99 / 799; // mm per px of the reference's 799px-wide image
const ADVANCED_BUBBLES: [number, number, number][] = (
  [
    [128, 597, 10], [238, 597, 28], [350, 597, 38], [458, 597, 38], [567, 597, 28], [677, 597, 12],
    [75, 692, 17], [185, 692, 30], [292, 692, 38], [400, 692, 45], [512, 692, 38], [622, 692, 30], [730, 692, 14],
    [128, 790, 20], [238, 790, 38], [567, 790, 38], [677, 790, 20],
    [292, 885, 32], [512, 885, 32],
    [236, 985, 12], [350, 985, 30], [458, 985, 30], [568, 985, 12],
    [400, 1080, 28], [512, 1080, 8],
  ] as [number, number, number][]
).map(([x, y, r]) => [x * ADVANCED_SCALE, y * ADVANCED_SCALE, r * ADVANCED_SCALE]);

function GrlRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grl-row">
      <b>{label}</b>
      <i aria-hidden="true" />
      <span>{value}</span>
    </div>
  );
}

function GrlQr({ verifyUrl, isIssued }: { verifyUrl: string | null; isIssued: boolean }) {
  return (
    <div className="grl-qr">
      <QrCode value={verifyUrl ?? "PREVIEW-NOT-ISSUED"} size={320} />
      {!isIssued && (
        <div className="cert-doc-qr-watermark">
          <span>Preview — not issued</span>
        </div>
      )}
    </div>
  );
}

/** GRL's real appraised-value line: "$10,000.00" for USD, "AED 10,000.00"
 * for any other currency code. Returns null (omit all 3 value lines)
 * when no appraised value was entered. */
function formatAppraisedValue(data: Record<string, unknown>): string | null {
  if (data.appraisedValue === undefined || data.appraisedValue === null || data.appraisedValue === "") return null;
  const amount = Number(data.appraisedValue);
  const formatted = Number.isFinite(amount)
    ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : String(data.appraisedValue);
  const currency = typeof data.appraisedValueCurrency === "string" ? data.appraisedValueCurrency : "";
  if (currency === "USD" || currency === "") return `$${formatted}`;
  return `${currency} ${formatted}`;
}

/** "M. Zarook Haniffa\nFormer member of Local Government\n..." -> one
 * line per newline. Returns [] (omit the left dotted line and block) for
 * empty/whitespace-only input. */
function splitAuthorizedByLines(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim()) return [];
  return value.split("\n").map((s) => s.trim()).filter(Boolean);
}

export function SapphireReportSheet({
  certificate,
  laboratory,
  data,
  heroPhoto,
  verifyUrl,
  reportNumber,
  date,
  reference,
  signatureUrl,
  onPhotoStatusChange,
  photoRetryToken,
  revoked,
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
  data: Record<string, unknown>;
  heroPhoto: CertificatePreviewPhoto | undefined;
  verifyUrl: string | null;
  reportNumber: string;
  date: string;
  reference: string;
  signatureUrl?: string;
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  photoRetryToken?: number;
  revoked?: boolean;
}) {
  const grl = isGrlLaboratory(laboratory);
  const logoSrc = grl ? GRL_ASSETS.logoLockup : laboratory?.logoUrl ?? null;
  const isIssued = Boolean(certificate.qrIdentifier);
  return (
    <div className="grl-page grl-sapphire" data-print-page="grl-report">
      {revoked && <RevokedWatermark size="a4" />}
      <Bubbles w={210} h={297} points={SAPPHIRE_BUBBLES} />
      {logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="grl-logo" src={logoSrc} alt={`${laboratory?.name ?? "Laboratory"} logo`} />
      ) : null}
      <PhotoSlot heroPhoto={heroPhoto} note onPhotoStatusChange={onPhotoStatusChange} retryToken={photoRetryToken} />
      <div className="grl-title">SAPPHIRE REPORT</div>
      <div className="grl-titlerule" />
      <div className="grl-head grl-h1">
        <b>Report Number</b>
        {reportNumber}
      </div>
      <div className="grl-head grl-h2">
        <b>Date</b>
        {date}
      </div>
      <div className="grl-head grl-h3">
        <b>Reference</b>
        {reference}
      </div>
      <div className="grl-rows">
        <GrlRow label="Item" value={getGemstoneValue(data, "itemDescription", "A loose faceted gemstone")} />
        <GrlRow label="Weight" value={getGemstoneWeight(data)} />
        <GrlRow label="Dimension" value={getGemstoneValue(data, "dimensionsMm")} />
        <div className="grl-gap" />
        <GrlRow label="Shape" value={getGemstoneValue(data, "shape")} />
        <GrlRow label="Cut" value={getGemstoneValue(data, "cut")} />
        <GrlRow label="Color" value={getGemstoneValue(data, "color")} />
        <GrlRow label="Transparency" value={getGemstoneValue(data, "transparency")} />
        <div className="grl-gap" />
        <GrlRow label="Species" value={getGemstoneValue(data, "species")} />
        <GrlRow label="Variety" value={getGemstoneValue(data, "variety")} />
        <GrlRow label="Origin" value={getGemstoneValue(data, "origin")} />
        <GrlRow label="Comments" value={getGemstoneComments(data)} />
      </div>
      <div className="grl-reverse">See reverse for terms and limitation.</div>
      {signatureUrl ? (
        <div
          className="grl-sig"
          role="img"
          aria-label="Gemmologist signature"
          style={{ WebkitMaskImage: `url(${signatureUrl})`, maskImage: `url(${signatureUrl})` }}
        />
      ) : null}
      <div className="grl-gemmologist">
        {grl ? (
          <>
            <span>( Gemmologist )</span>
            {linesOf(GRL_GEMMOLOGIST_LINES.join("\n"))}
          </>
        ) : (
          <span>Authorized Signatory</span>
        )}
      </div>
      <GrlQr verifyUrl={verifyUrl} isIssued={isIssued} />
      {grl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="grl-badges" src={GRL_ASSETS.accreditationBadges} alt="Accreditation memberships" />
          <div className="grl-address">{GRL_ADDRESS_LINE}</div>
        </>
      ) : null}
    </div>
  );
}

export function AdvancedReportSheet({
  certificate,
  laboratory,
  data,
  heroPhoto,
  verifyUrl,
  date,
  signatureUrl,
  onPhotoStatusChange,
  photoRetryToken,
  revoked,
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
  data: Record<string, unknown>;
  heroPhoto: CertificatePreviewPhoto | undefined;
  verifyUrl: string | null;
  date: string;
  signatureUrl?: string;
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  photoRetryToken?: number;
  revoked?: boolean;
}) {
  const grl = isGrlLaboratory(laboratory);
  const logoSrc = grl ? GRL_ASSETS.logoLockup : laboratory?.logoUrl ?? null;
  const isIssued = Boolean(certificate.qrIdentifier);
  const hasRating = data.grlRating !== undefined && data.grlRating !== null && data.grlRating !== "";
  const ratingLabel = typeof data.ratingLabel === "string" && data.ratingLabel ? data.ratingLabel : "";
  const appraised = formatAppraisedValue(data);
  const authorizedByLines = splitAuthorizedByLines(data.authorizedBy);

  return (
    <div className="grl-page grl-advanced" data-print-page="grl-report">
      {revoked && <RevokedWatermark size="a6" />}
      <Bubbles w={99} h={210} points={ADVANCED_BUBBLES} />
      {logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="grl-logo" src={logoSrc} alt={`${laboratory?.name ?? "Laboratory"} logo`} />
      ) : null}
      <div className="grl-title">ADVANCED REPORT</div>
      <div className="grl-titlerule" />
      {hasRating && (
        <>
          <div className="grl-ratinglabel">GRL RATING</div>
          <svg className="grl-diamond" viewBox="0 0 99 210" aria-hidden="true">
            <polygon
              points="39.5,52 59.6,52 64.3,59.2 49.55,79.2 34.8,59.2"
              fill="#fff"
              stroke="#be9c06"
              strokeWidth={0.55}
              strokeLinejoin="miter"
            />
            <polyline points="58.9,52.6 63.4,59.2 49.9,77.6" fill="none" stroke="#be9c06" strokeWidth={0.3} />
          </svg>
          <div className="grl-rating">{String(data.grlRating)}%</div>
          {ratingLabel && <div className="grl-ratingword">{ratingLabel}</div>}
        </>
      )}
      <div className="grl-date">{date}</div>
      <PhotoSlot heroPhoto={heroPhoto} onPhotoStatusChange={onPhotoStatusChange} retryToken={photoRetryToken} />
      <div className="grl-side grl-side-l">
        <b>Variety</b>
        {getGemstoneValue(data, "variety")}
      </div>
      <div className="grl-side grl-side-r">
        <b>Weight</b>
        {getGemstoneWeight(data)}
      </div>
      {appraised ? (
        <>
          <div className="grl-value">{appraised}</div>
          <div className="grl-valueline">The total appraised retail replacement value</div>
          <div className="grl-valuenote">This valuation is only for insurance purposes</div>
        </>
      ) : null}
      {authorizedByLines.length > 0 ? (
        <>
          <div className="grl-sigline grl-sigline-l" />
          <div className="grl-signer grl-signer-l">
            {authorizedByLines.length > 1 ? (
              // authorizedBy had explicit newlines: first line is the name
              // (larger, matching the gemmologist block's own name line),
              // the rest are descriptor lines underneath.
              <>
                <span>{authorizedByLines[0]}</span>
                {linesOf(authorizedByLines.slice(1).join("\n"))}
              </>
            ) : (
              // Free text with no newlines: don't force a line break that
              // isn't there — let it wrap naturally inside the block
              // (clamped to 3 lines by CSS) instead of overflowing.
              authorizedByLines[0]
            )}
          </div>
        </>
      ) : null}
      {signatureUrl ? (
        <div
          className="grl-sig grl-sig-r"
          role="img"
          aria-label="Gemmologist signature"
          style={{ WebkitMaskImage: `url(${signatureUrl})`, maskImage: `url(${signatureUrl})` }}
        />
      ) : null}
      <div className="grl-sigline grl-sigline-r" />
      <div className="grl-signer grl-signer-r">
        {grl ? (
          <>
            <span>( Gemmologist )</span>
            {linesOf(GRL_GEMMOLOGIST_LINES.join("\n"))}
          </>
        ) : (
          <span>Authorized Signatory</span>
        )}
      </div>
      <GrlQr verifyUrl={verifyUrl} isIssued={isIssued} />
      <div className="grl-qrnote">
        {isIssued
          ? "Scan the QR for more information"
          : "A real, scannable QR code is generated automatically once this certificate is issued."}
      </div>
      {grl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="grl-badges" src={GRL_ASSETS.accreditationBadges} alt="Accreditation memberships" />
          <div className="grl-address">
            {GRL_CONTACT.addressLine} | Mob : {GRL_CONTACT.mobile} | Tel :&nbsp; {GRL_CONTACT.tel}
            <br />
            Email : {GRL_CONTACT.email}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** The real reverse page: a white "Terms & Limitation" panel (98.8mm)
 * beside GRL's own red tri-fold cover artwork (198.2mm, logo and
 * "GEMSTONE REPORT" already part of the image). A4 landscape, 1 page —
 * shown once after whichever paper report(s) are ticked, never for the
 * other 4 (single fixed layout) certificate types or for other tenants
 * (GRL's own legal text and cover artwork, gated the same as the rest of
 * this file's GRL-only content). */
export function TermsSheet({ laboratory, revoked }: { laboratory: Laboratory | null; revoked?: boolean }) {
  if (!isGrlLaboratory(laboratory)) return null;
  return (
    <div className="grl-page grl-terms" data-print-page="grl-report">
      {revoked && <RevokedWatermark size="a4" />}
      <div className="grl-panel">
        <h1>TERMS &amp; LIMITATION</h1>
        {GRL_TERMS.map((p, i) => (
          <p key={i}>{linesOf(p)}</p>
        ))}
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="grl-cover" src={GRL_ASSETS.termsCover} alt="Gem Research Lab" />
    </div>
  );
}
