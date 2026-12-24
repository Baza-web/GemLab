import Link from "next/link";
import type { VerificationResult } from "../../lib/verify-api";

const STATUS_LABELS: Record<VerificationResult["status"], string> = {
  VALID: "Valid",
  AMENDED: "Amended — see current version",
  SUPERSEDED: "Superseded by a newer certificate",
  REVOKED: "Revoked",
  CANCELLED: "Cancelled",
  NOT_FOUND: "Not found",
};

const STATUS_CLASS: Record<VerificationResult["status"], string> = {
  VALID: "verify-badge verify-badge-valid",
  AMENDED: "verify-badge verify-badge-warn",
  SUPERSEDED: "verify-badge verify-badge-warn",
  REVOKED: "verify-badge verify-badge-bad",
  CANCELLED: "verify-badge verify-badge-bad",
  NOT_FOUND: "verify-badge verify-badge-bad",
};

const CERTIFICATE_TYPE_LABELS: Record<string, string> = {
  GEMSTONE_IDENTIFICATION: "Gemstone Identification Report",
  DIAMOND_GRADING: "Diamond Grading Report",
  COLORED_STONE_ORIGIN: "Colored Stone Origin Report",
  JEWELLERY_APPRAISAL: "Jewellery Appraisal Certificate",
  PEARL_IDENTIFICATION: "Pearl Identification Report",
};

const KEY_LABEL_OVERRIDES: Record<string, string> = {
  grlRating: "GRL Rating (%)",
  dimensionsMm: "Dimension",
};

function humanizeKey(key: string): string {
  if (KEY_LABEL_OVERRIDES[key]) return KEY_LABEL_OVERRIDES[key];
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

/** The month in words: 3/11 and 11/3 mean different days to different readers. */
function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function FieldList({ entries }: { entries: Record<string, unknown> }) {
  const rows = Object.entries(entries).filter(([key]) => key !== "kind");
  if (rows.length === 0) return null;
  return (
    <dl className="verify-field-list">
      {rows.map(([key, value]) => (
        <div key={key}>
          <dt>{humanizeKey(key)}</dt>
          <dd>{formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function VerificationView({
  result,
  photos,
}: {
  result: VerificationResult;
  photos: Array<{ id: string; originalFilename: string; url: string | null }>;
}) {
  return (
    <div>
      <p className="verify-live-notice">
        This result was just re-checked against the issuing laboratory&rsquo;s live records. A photo or PDF
        alone proves nothing — always verify live at <strong>gemlab.baza-boutique.com/verify</strong>.
      </p>

      <div className="gl-card">
        <span className={STATUS_CLASS[result.status]}>{STATUS_LABELS[result.status]}</span>

        {result.status === "NOT_FOUND" ? (
          <p style={{ marginTop: "1rem" }}>
            No certificate matches this number or code. Double-check it for typos, or contact the issuing
            laboratory directly.
          </p>
        ) : result.status === "REVOKED" ? (
          // Never show the subject, certificate data or photos for a
          // revoked certificate, and never the reason or who revoked it
          // — the backend's response for REVOKED carries none of that,
          // but this branch also makes sure nothing is laid out as if it
          // were still a valid certificate.
          <>
            <h1 style={{ margin: "0.75rem 0 0.25rem" }}>{result.certificateNumber}</h1>
            <div className="verify-meta">
              {result.laboratory && (
                <p>
                  Issued by <strong>{result.laboratory.name}</strong> ({result.laboratory.country})
                </p>
              )}
            </div>
            <p style={{ marginTop: "1rem" }}>
              This certificate has been revoked by the laboratory
              {result.revokedAt ? ` on ${formatDate(result.revokedAt)}` : ""}. It is no longer
              valid and its details are no longer shown here. Contact the issuing laboratory directly with any
              questions.
            </p>
          </>
        ) : (
          <>
            <h1 style={{ margin: "0.75rem 0 0.25rem" }}>{result.certificateNumber}</h1>
            {result.type && <p className="verify-muted">{CERTIFICATE_TYPE_LABELS[result.type] ?? result.type}</p>}

            <div className="verify-meta">
              {result.laboratory && (
                <p>
                  Issued by <strong>{result.laboratory.name}</strong> ({result.laboratory.country})
                </p>
              )}
              {result.issuedAt && <p>Issued on {formatDate(result.issuedAt)}</p>}
            </div>

            {result.subject && Object.keys(result.subject).length > 0 && (
              <>
                <h2 className="verify-section-heading">Subject</h2>
                <FieldList entries={result.subject} />
              </>
            )}

            {result.data && Object.keys(result.data).length > 0 && (
              <>
                <h2 className="verify-section-heading">Certificate details</h2>
                <FieldList entries={result.data} />
              </>
            )}

            {photos.length > 0 && (
              <>
                <h2 className="verify-section-heading">Photos</h2>
                <div className="verify-photo-grid">
                  {photos
                    .filter((photo) => photo.url)
                    .map((photo) => (
                      // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived S3 URL
                      <img key={photo.id} src={photo.url!} alt={photo.originalFilename} />
                    ))}
                </div>
              </>
            )}
          </>
        )}
      </div>

      <Link href="/verify" className="verify-again">
        Check another certificate
      </Link>
    </div>
  );
}
