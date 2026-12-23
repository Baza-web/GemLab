import type { Certificate, CertificatePreviewPhoto, Laboratory } from "../../../../lib/types";
import { QrCode } from "../QrCode";
import { getGemstoneComments, getGemstoneValue, getGemstoneWeight } from "./gemstoneFieldFormat";
import { CARD_TERMS_CONDENSED, GRL_ASSETS, GRL_CONTACT, GRL_LAB_SIGNATORY, isGrlLaboratory } from "./grlBranding";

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

function CardFieldCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="pvc-cell">
      <span>{label}</span>
      <b>{value}</b>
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

function CardFront({
  certificate,
  laboratory,
  heroPhoto,
  verifyUrl,
  signatureUrl,
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
  heroPhoto: CertificatePreviewPhoto | undefined;
  verifyUrl: string | null;
  signatureUrl?: string;
}) {
  const data = certificate.data as Record<string, unknown>;
  const grl = isGrlLaboratory(laboratory);
  const reportNumber = certificate.certificateNumber ?? "Allocated upon issuance";
  const date = certificate.issuedAt ? formatLongDate(certificate.issuedAt) : formatLongDate(certificate.createdAt);
  const isIssued = Boolean(certificate.qrIdentifier);

  return (
    <div className="pvc-side pvc-front">
      <div className="pvc-bg" style={{ background: "#0e0e10" }} />
      <div className="pvc-leftpanel">
        <CardFracture />
      </div>
      <div className="pvc-halo" />
      <div className="pvc-disc">
        {heroPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed S3 URL
          <img src={heroPhoto.url} alt={heroPhoto.originalFilename} />
        ) : null}
      </div>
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
        <CardFieldCell label="Species" value={getGemstoneValue(data, "species")} />
        <CardFieldCell label="Variety" value={getGemstoneValue(data, "variety")} />
        <CardFieldCell label="Weight" value={getGemstoneWeight(data)} />
        <CardFieldCell label="Dimension" value={getGemstoneValue(data, "dimensionsMm")} />
        <CardFieldCell label="Shape" value={getGemstoneValue(data, "shape")} />
        <CardFieldCell label="Cut" value={getGemstoneValue(data, "cut")} />
        <CardFieldCell label="Colour" value={getGemstoneValue(data, "color")} />
        <CardFieldCell label="Transparency" value={getGemstoneValue(data, "transparency")} />
        <CardFieldCell label="Origin" value={getGemstoneValue(data, "origin")} />
        <CardFieldCell label="Comments" value={getGemstoneComments(data)} />
      </div>
      {signatureUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed S3 URL
        <img className="pvc-sig" src={signatureUrl} alt="Gemmologist signature" />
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

function CardBack({ laboratory }: { laboratory: Laboratory | null }) {
  const grl = isGrlLaboratory(laboratory);
  return (
    <div className="pvc-side pvc-back">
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
}: {
  certificate: Certificate;
  laboratory: Laboratory | null;
  heroPhoto: CertificatePreviewPhoto | undefined;
  verifyUrl: string | null;
  signatureUrl?: string;
  bleed: boolean;
}) {
  const pageW = bleed ? CARD_W_MM + 2 * BLEED_MM : CARD_W_MM;
  const pageH = bleed ? CARD_H_MM + 2 * BLEED_MM : CARD_H_MM;
  const offset = bleed ? BLEED_MM : 0;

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
              />
            </div>
          </div>
        </div>
        <div className="pvc-board-item">
          <div className="pvc-board-label">Back</div>
          <div className="pvc-zoom">
            <div className="pvc-side-clip">
              <CardBack laboratory={laboratory} />
            </div>
          </div>
        </div>
      </div>

      {/* Print-only: front then back, each its own page, no rounding/shadow,
          bled or trimmed to exact CR80 size per the `bleed` prop. */}
      <div className="pvc-print-only">
        <div className="pvc-print-page" style={{ width: `${pageW}mm`, height: `${pageH}mm` }}>
          <div className="pvc-print-offset" style={{ left: `${offset}mm`, top: `${offset}mm` }}>
            <CardFront
              certificate={certificate}
              laboratory={laboratory}
              heroPhoto={heroPhoto}
              verifyUrl={verifyUrl}
              signatureUrl={signatureUrl}
            />
          </div>
        </div>
        <div className="pvc-print-page pvc-print-page-last" style={{ width: `${pageW}mm`, height: `${pageH}mm` }}>
          <div className="pvc-print-offset" style={{ left: `${offset}mm`, top: `${offset}mm` }}>
            <CardBack laboratory={laboratory} />
          </div>
        </div>
      </div>
    </>
  );
}
