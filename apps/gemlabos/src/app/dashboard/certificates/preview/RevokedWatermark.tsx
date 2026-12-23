/** Shown on every printable layout (generic cert-doc, GRL paper sheets,
 * PVC card front/back) whenever the certificate is REVOKED, so it can
 * never be reprinted looking like a valid certificate — see
 * `.cert-revoked-watermark` in globals.css. `size` picks the text size
 * for each layout's physical dimensions. A standalone file (rather than
 * living in CertificateDocument.tsx, which imports the sheet/card
 * components that need this) to avoid a circular import. */
export function RevokedWatermark({ size }: { size: "generic" | "a4" | "a6" | "card" }) {
  return (
    <div className={`cert-revoked-watermark size-${size}`} aria-hidden="true">
      <span>Revoked</span>
    </div>
  );
}
