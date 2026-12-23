"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Certificate, CertificatePreviewPhoto, Laboratory } from "../../../../lib/types";
import { RevokedWatermark } from "./RevokedWatermark";
import { QrCode } from "../QrCode";
import { getGemstoneComments, getGemstoneValue, getGemstoneWeight } from "./gemstoneFieldFormat";
import { CARD_TERMS_CONDENSED, GRL_ASSETS, GRL_CONTACT, GRL_LAB_SIGNATORY, isGrlLaboratory } from "./grlBranding";

/** The card's base field-value size and the floor it may shrink to before
 * giving up and wrapping to 2 lines instead. A certificate value must
 * never render truncated with "…" — a physical certificate that drops a
 * unit or cuts a word off is worse than one that's printed a size
 * smaller. */
const CARD_FIELD_FONT_MAX_PT = 5.9;
const CARD_FIELD_FONT_FLOOR_PT = 5.2;
/** Once a value needs to wrap (doesn't fit on one line even at the
 * floor), the row's fixed 5mm height has very little room left over
 * after the field label — not enough for 2 lines at the same floor size
 * and normal line-height. Wrapped text shrinks further, down to this
 * size, with a tighter line-height, specifically to make 2 lines fit in
 * that remaining space without the next row's label overlapping it. */
const CARD_FIELD_WRAP_FONT_FLOOR_PT = 3.9;
const CARD_FIELD_WRAP_LINE_HEIGHT = 1.08;

/** GRL's "PVC Card" — Version C ("Noir") of
 * docs/reference-certificates/card-design/cards.mjs, ported to React. A
 * credit-card-sized (CR80, 85.6 × 53.98mm) physical card: black/gold
 * front carrying the gemstone data + QR, red back carrying a condensed
 * Terms & Limitation. This is the 3rd selectable GEMSTONE_IDENTIFICATION
 * layout alongside the Sapphire Report and Advanced Report — same data,
 * a different physical medium.
 *
 * Reuses CertFooterBrand's assets/constants and the Sapphire Report's
 * field-formatting helpers (gemstoneFieldFormat.ts) rather than a second
 * copy, per the field mapping being identical to the paper report. */

function formatLongDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

export interface CardFieldFit {
  fontPt: number;
  wrap: boolean;
  overflow: boolean;
  /** Only meaningful when wrap is true — a tighter line-height than the
   * normal single-line one, since a wrapped 2-line value has to fit in
   * whatever's left of the 5mm row after the field label above it. */
  lineHeight?: number;
}

/**
 * Renders a card field value that shrinks to fit rather than ever
 * truncating with an ellipsis: first tries smaller font sizes on one
 * line down to the floor, then — only if it still doesn't fit at the
 * floor — wraps onto 2 lines at the floor size. If it's still too tall
 * even wrapped, the resolved fit's `overflow` is true, so the preview
 * toolbar can warn staff before they print, rather than silently cutting
 * the value off.
 *
 * Measuring only works on an element that's actually laid out —
 * `clientWidth`/`scrollWidth`/`scrollHeight` are all 0 on a `display:
 * none` element, which the print-only copy of this card is until the
 * moment printing actually starts. So only the on-screen copy measures
 * (no `fit` prop given); its result is lifted up to `PvcCard` and handed
 * back down as `fit` to BOTH copies, so the print-only copy renders the
 * already-resolved size instead of running its own (unreliable) pass.
 */
function CardFieldCell({
  label,
  value,
  fit,
  skipMeasure,
  onResolved,
}: {
  label: string;
  value: string;
  fit?: CardFieldFit;
  /** True for the print-only copy: it must never run its own measurement
   * (its box is `display:none` outside of actual printing, so clientWidth/
   * scrollWidth always read 0 there and would wrongly conclude "fits at
   * max size", racing with and overwriting the on-screen copy's real
   * measurement). It always renders from the `fit` prop instead, which
   * starts undefined and is filled in once the on-screen copy resolves. */
  skipMeasure?: boolean;
  onResolved?: (label: string, fit: CardFieldFit) => void;
}) {
  const valueRef = useRef<HTMLElement>(null);
  const cellRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<CardFieldFit>({ fontPt: CARD_FIELD_FONT_MAX_PT, wrap: false, overflow: false });

  useLayoutEffect(() => {
    if (skipMeasure) return; // the print-only copy: renders from `fit` once the board copy resolves it
    const el = valueRef.current;
    const cell = cellRef.current;
    if (!el || !cell) return;

    const measure = () => {
      el.style.whiteSpace = "nowrap";
      let size = CARD_FIELD_FONT_MAX_PT;
      let fitsOneLine = false;
      for (; size >= CARD_FIELD_FONT_FLOOR_PT - 0.001; size = Math.round((size - 0.1) * 10) / 10) {
        el.style.fontSize = `${size}pt`;
        if (el.scrollWidth <= el.clientWidth + 0.5) {
          fitsOneLine = true;
          break;
        }
      }

      let resolved: CardFieldFit;
      if (fitsOneLine) {
        resolved = { fontPt: size, wrap: false, overflow: false };
      } else {
        // Doesn't fit even at the floor on one line — wrap, and shrink
        // further (a wrapped line can afford to be smaller than the
        // single-line floor, down to its own floor) with a tighter
        // line-height, trying to fit 2 lines in whatever's left of the
        // cell below the field label. The available height is measured
        // against the label specifically, not the whole cell, since the
        // cell itself may be taller than 5mm by the time this runs (an
        // earlier field in the same row may already have grown it).
        // clientHeight, not getBoundingClientRect() — the on-screen board
        // is rendered inside a CSS `zoom`-scaled ancestor (.pvc-zoom),
        // which getBoundingClientRect() reports in zoomed visual pixels
        // but clientHeight/scrollHeight do NOT scale with; mixing the two
        // here previously computed a near-zero "available" height (the
        // actual root cause of every 2-line value being flagged as
        // overflowing even when it visibly fit with room to spare).
        const labelEl = cell.querySelector<HTMLElement>("span");
        const labelHeight = labelEl?.clientHeight ?? 0;
        const availableHeight = cell.clientHeight - labelHeight;

        el.style.whiteSpace = "normal";
        let wrapSize = CARD_FIELD_FONT_FLOOR_PT;
        let wrapOverflowed = true;
        for (; wrapSize >= CARD_FIELD_WRAP_FONT_FLOOR_PT - 0.001; wrapSize = Math.round((wrapSize - 0.1) * 10) / 10) {
          el.style.fontSize = `${wrapSize}pt`;
          el.style.lineHeight = `${CARD_FIELD_WRAP_LINE_HEIGHT}`;
          // A larger tolerance than the width check above — scrollHeight
          // on wrapped text includes font-metric ascent/descent that can
          // read a couple of px taller than what's visually needed even
          // for an ordinary value with descenders (e.g. "step-cut
          // rectangular"), which must not be flagged as overflow.
          if (el.scrollHeight <= availableHeight + 2) {
            wrapOverflowed = false;
            break;
          }
        }
        if (wrapOverflowed) {
          // Still doesn't fit even at the wrap floor — keep the floor
          // size (most readable of the sizes tried) and flag overflow so
          // the toolbar warns staff. It's still rendered in full (never
          // clipped), just visually tight against whatever follows.
          wrapSize = CARD_FIELD_WRAP_FONT_FLOOR_PT;
          el.style.fontSize = `${wrapSize}pt`;
        }
        resolved = { fontPt: wrapSize, wrap: true, overflow: wrapOverflowed, lineHeight: CARD_FIELD_WRAP_LINE_HEIGHT };
      }
      setMeasured(resolved);
      onResolved?.(label, resolved);
    };

    // Measure once immediately (best-effort, in case fonts are already
    // cached/loaded) and again once the real webfonts are confirmed
    // loaded — measuring against a fallback font's narrower metrics would
    // wrongly conclude "fits at max size", only for the real (usually
    // wider) font to then overflow the cell with nothing re-checking it.
    measure();
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (valueRef.current === el) measure();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-measure only when the value text itself changes
  }, [value, fit]);

  const effective = fit ?? measured;
  return (
    <div className="pvc-cell" ref={cellRef}>
      <span>{label}</span>
      <b
        ref={valueRef}
        style={{
          fontSize: `${effective.fontPt}pt`,
          whiteSpace: effective.wrap ? "normal" : "nowrap",
          lineHeight: effective.wrap && effective.lineHeight ? effective.lineHeight : undefined,
        }}
      >
        {value}
      </b>
    </div>
  );
}

function CardFracture({
  color = "#be9c06",
  strokeWidth = 1.1,
  opacity = 0.5,
}: {
  color?: string;
  strokeWidth?: number;
  opacity?: number;
}) {
  return (
    <svg
      className="pvc-fracture"
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={opacity}
      aria-hidden="true"
    >
      <path d="M21,0 L57,100 M0,7 L28,22 M0,34.5 L29,24 M69.6,0 L100,10.5 M93.5,0 L92.5,7 M100,4 L95,8.5 M43,20 L96,68 M34,35 L43,20 M34,35 L45.5,68 M79.5,51.5 L100,37.5 M96,68 L100,64.5 M96,68 L86,92 L100,84 M21,27.5 L2.5,65.5 M9,53 L34,100 M2.5,65.5 L45,68.5 M67,42.5 L61,100 M0,58 L2.5,65.5 L0,71 M0,84 L8,100 M21,79 L8.5,96" />
    </svg>
  );
}

function QrSlot({
  verifyUrl,
  isIssued,
}: {
  verifyUrl: string | null;
  isIssued: boolean;
}) {
  return (
    <div className="pvc-qrtile">
      <div className="pvc-qrtile-inner">
        <QrCode value={verifyUrl ?? "PREVIEW-NOT-ISSUED"} size={480} />
        {!isIssued && (
          <div className="pvc-qr-draft-mark">
            <span>PREVIEW — NOT ISSUED</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** The card's own small version of GrlReportSheets' PhotoSlot error
 * handling — a signed S3 photo URL that fails to load must never render
 * as a broken-image icon with its filename inside the gold ring. */
function CardDisc({
  heroPhoto,
  onPhotoStatusChange,
  retryToken,
}: {
  heroPhoto: CertificatePreviewPhoto | undefined;
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  retryToken?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [heroPhoto?.url, retryToken]);

  if (!heroPhoto || failed) return null;
  return (
    <div className="pvc-disc">
      {/* eslint-disable-next-line @next/next/no-img-element -- signed S3 URL */}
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
  );
}

function CardFront({
  certificate,
  laboratory,
  heroPhoto,
  verifyUrl,
  signatureUrl,
  fieldFits,
  skipMeasure,
  onFieldResolved,
  onPhotoStatusChange,
  photoRetryToken,
  revoked,
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
  heroPhoto: CertificatePreviewPhoto | undefined;
  verifyUrl: string | null;
  signatureUrl?: string;
  fieldFits?: Record<string, CardFieldFit>;
  /** True for the print-only copy — see CardFieldCell's doc comment. */
  skipMeasure?: boolean;
  onFieldResolved?: (label: string, fit: CardFieldFit) => void;
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  photoRetryToken?: number;
  revoked?: boolean;
}) {
  const data = certificate.data as Record<string, unknown>;
  const grl = isGrlLaboratory(laboratory);
  const reportNumber = certificate.certificateNumber ?? "Allocated upon issuance";
  const date = certificate.issuedAt ? formatLongDate(certificate.issuedAt) : formatLongDate(certificate.createdAt);
  const isIssued = Boolean(certificate.qrIdentifier);

  return (
    <div className="pvc-side pvc-front">
      {revoked && <RevokedWatermark size="card" />}
      <div className="pvc-bg" style={{ background: "#0e0e10" }} />
      <div className="pvc-leftpanel">
        <CardFracture />
      </div>
      <div className="pvc-halo" />
      {/* The gold ring (.pvc-halo above) is a design element on its own —
          a white disc with nothing in it read as a broken/empty photo
          slot, so the disc itself only renders when there's an actual
          photo to show. */}
      <CardDisc heroPhoto={heroPhoto} onPhotoStatusChange={onPhotoStatusChange} retryToken={photoRetryToken} />
      <QrSlot verifyUrl={verifyUrl} isIssued={isIssued} />
      <div className="pvc-scan">SCAN TO VERIFY</div>
      {grl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="pvc-logo" src={GRL_ASSETS.logoLight} alt={`${laboratory?.name} logo`} />
      ) : laboratory?.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="pvc-logo" src={laboratory.logoUrl} alt={`${laboratory.name} logo`} />
      ) : null}
      <div className="pvc-title">GEMSTONE REPORT</div>
      <div className="pvc-meta">
        No. {reportNumber}
        <br />
        {date}
      </div>
      <div className="pvc-rule" />
      <div className="pvc-grid">
        {(
          [
            ["Species", getGemstoneValue(data, "species")],
            ["Variety", getGemstoneValue(data, "variety")],
            ["Weight", getGemstoneWeight(data)],
            ["Dimension", getGemstoneValue(data, "dimensionsMm")],
            ["Shape", getGemstoneValue(data, "shape")],
            ["Cut", getGemstoneValue(data, "cut")],
            ["Colour", getGemstoneValue(data, "color")],
            ["Transparency", getGemstoneValue(data, "transparency")],
            ["Origin", getGemstoneValue(data, "origin")],
            ["Comments", getGemstoneComments(data)],
          ] as const
        ).map(([label, value]) => (
          <CardFieldCell
            key={label}
            label={label}
            value={value}
            fit={fieldFits?.[label]}
            skipMeasure={skipMeasure}
            onResolved={onFieldResolved}
          />
        ))}
      </div>
      {signatureUrl ? (
        <div
          className="pvc-sig"
          role="img"
          aria-label="Gemmologist signature"
          style={{
            WebkitMaskImage: `url(${signatureUrl})`,
            maskImage: `url(${signatureUrl})`,
          }}
        />
      ) : null}
      <div className="pvc-reverse pvc-serif">See reverse for terms and limitation.</div>
      <div className="pvc-sign">
        {grl ? (
          <>
            <b>{GRL_LAB_SIGNATORY.name}</b> &middot; {GRL_LAB_SIGNATORY.credential} &middot; {GRL_LAB_SIGNATORY.role}
          </>
        ) : (
          <b>Authorized Signatory</b>
        )}
      </div>
      <div className="pvc-strip" />
    </div>
  );
}

function CardBack({ laboratory, revoked }: { laboratory: Laboratory | null; revoked?: boolean }) {
  const grl = isGrlLaboratory(laboratory);
  return (
    <div className="pvc-side pvc-back">
      {revoked && <RevokedWatermark size="card" />}
      <div className="pvc-bg" style={{ background: "#0e0e10" }} />
      <div className="pvc-redpanel">
        <CardFracture color="#d05e00" strokeWidth={1.5} opacity={1} />
        {grl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="pvc-rlogo" src={GRL_ASSETS.logoOnRed} alt={`${laboratory?.name} logo`} />
        ) : null}
        <div className="pvc-gr">GEMSTONE REPORT</div>
      </div>
      <div className="pvc-terms pvc-serif">
        <h4>TERMS &amp; LIMITATION</h4>
        {CARD_TERMS_CONDENSED.map((t, i) => (
          <p key={i}>{t}</p>
        ))}
      </div>
      {grl && (
        <div className="pvc-badgeplate">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={GRL_ASSETS.accreditationBadges} alt="Accreditation memberships" />
        </div>
      )}
      {grl && (
        <p className="pvc-contact">
          {GRL_CONTACT.addressLine}
          <br />
          {GRL_CONTACT.mobile} | {GRL_CONTACT.email}
        </p>
      )}
    </div>
  );
}

const CARD_W_MM = 85.6;
const CARD_H_MM = 53.98;
const BLEED_MM = 3;

export function PvcCard({
  certificate,
  laboratory,
  heroPhoto,
  verifyUrl,
  signatureUrl,
  bleed,
  onOverflowingFields,
  onPhotoStatusChange,
  photoRetryToken,
  revoked,
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
  heroPhoto: CertificatePreviewPhoto | undefined;
  verifyUrl: string | null;
  signatureUrl?: string;
  bleed: boolean;
  /** Field labels that still don't fit even at the floor size, wrapped —
   * reported so the preview toolbar can warn staff before they print
   * rather than ever silently truncating a value. Empty array/omitted
   * when nothing overflows. */
  onOverflowingFields?: (labels: string[]) => void;
  onPhotoStatusChange?: (status: "loaded" | "error") => void;
  photoRetryToken?: number;
  revoked?: boolean;
}) {
  const pageW = bleed ? CARD_W_MM + 2 * BLEED_MM : CARD_W_MM;
  const pageH = bleed ? CARD_H_MM + 2 * BLEED_MM : CARD_H_MM;
  const offset = bleed ? BLEED_MM : 0;

  // Measured once by the on-screen copy (the only one that's actually
  // laid out — see CardFieldCell's doc comment) and handed to both
  // copies, so the print-only copy renders the already-resolved sizes
  // instead of attempting its own measurement against a display:none box.
  const [fieldFits, setFieldFits] = useState<Record<string, CardFieldFit>>({});
  const handleFieldResolved = (label: string, fitResult: CardFieldFit) => {
    setFieldFits((prev) => ({ ...prev, [label]: fitResult }));
  };
  // Reported from an effect (not from inside the setFieldFits updater
  // above) — calling a parent's setter mid-update like that triggers
  // React's "Cannot update a component while rendering a different
  // component" warning, since it's effectively a state update to a
  // different component happening during this one's commit.
  useEffect(() => {
    const overflowing = Object.entries(fieldFits)
      .filter(([, f]) => f.overflow)
      .map(([label]) => label);
    onOverflowingFields?.(overflowing);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-report when the resolved fits actually change
  }, [fieldFits]);

  return (
    <>
      {/* The injected @page override for this layout. Named (not the
          default/unnamed @page) so it never collides with the paper
          reports' own named pages when both the card and a paper report
          are ticked at once — this component is mounted (just
          display:none'd by [data-print-job-scope]) whenever PVC Card is
          ticked, regardless of which print job is currently running, so
          an unnamed @page here would silently resize every other page
          in the document too. */}
      <style>{`@media print { @page pvc-card { size: ${pageW}mm ${pageH}mm; margin: 0; } }`}</style>

      {/* On-screen board: zoomed, rounded, clipped — hidden in print. */}
      <div className="pvc-board" data-print-hide="true">
        <div className="pvc-board-item">
          <div className="pvc-board-label">Front</div>
          <div className="pvc-zoom">
            <div className="pvc-side-clip">
              <CardFront
                certificate={certificate}
                laboratory={laboratory}
                heroPhoto={heroPhoto}
                verifyUrl={verifyUrl}
                signatureUrl={signatureUrl}
                onFieldResolved={handleFieldResolved}
                onPhotoStatusChange={onPhotoStatusChange}
                photoRetryToken={photoRetryToken}
                revoked={revoked}
              />
            </div>
          </div>
        </div>
        <div className="pvc-board-item">
          <div className="pvc-board-label">Back</div>
          <div className="pvc-zoom">
            <div className="pvc-side-clip">
              <CardBack laboratory={laboratory} revoked={revoked} />
            </div>
          </div>
        </div>
      </div>

      {/* Print-only: front then back, each its own page, no rounding/shadow,
          bled or trimmed to exact CR80 size per the `bleed` prop. The
          front here reuses `fieldFits` resolved by the on-screen copy
          above rather than measuring itself (see CardFieldCell). */}
      <div className="pvc-print-only">
        <div className="pvc-print-page" style={{ width: `${pageW}mm`, height: `${pageH}mm` }}>
          <div className="pvc-print-offset" style={{ left: `${offset}mm`, top: `${offset}mm` }}>
            <CardFront
              certificate={certificate}
              laboratory={laboratory}
              heroPhoto={heroPhoto}
              verifyUrl={verifyUrl}
              signatureUrl={signatureUrl}
              fieldFits={fieldFits}
              skipMeasure
              onPhotoStatusChange={onPhotoStatusChange}
              photoRetryToken={photoRetryToken}
              revoked={revoked}
            />
          </div>
        </div>
        <div className="pvc-print-page pvc-print-page-last" style={{ width: `${pageW}mm`, height: `${pageH}mm` }}>
          <div className="pvc-print-offset" style={{ left: `${offset}mm`, top: `${offset}mm` }}>
            <CardBack laboratory={laboratory} revoked={revoked} />
          </div>
        </div>
      </div>
    </>
  );
}
