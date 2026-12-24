import { readStone, recorded } from "../../lib/stone";
import type { VerificationResult } from "../../lib/verify-api";
import { StoneDrawing } from "./StoneDrawing";

type Status = VerificationResult["status"];

const WORD: Record<Status, string> = {
  VALID: "Valid",
  AMENDED: "Amended",
  SUPERSEDED: "Replaced",
  REVOKED: "Withdrawn",
  CANCELLED: "Cancelled",
  NOT_FOUND: "Not found",
};

const TONE: Record<Status, string> = {
  VALID: "is-valid",
  AMENDED: "is-changed",
  SUPERSEDED: "is-changed",
  REVOKED: "is-bad",
  CANCELLED: "is-bad",
  NOT_FOUND: "is-bad",
};

const CERTIFICATE_TYPE_LABELS: Record<string, string> = {
  GEMSTONE_IDENTIFICATION: "Gemstone Identification Report",
  DIAMOND_GRADING: "Diamond Grading Report",
  COLORED_STONE_ORIGIN: "Colored Stone Origin Report",
  JEWELLERY_APPRAISAL: "Jewellery Appraisal Certificate",
  PEARL_IDENTIFICATION: "Pearl Identification Report",
};

const LABELS: Record<string, string> = {
  color: "Colour",
  colorGrade: "Colour grade",
  weightCarats: "Weight",
  caratWeight: "Weight",
  grossWeightGrams: "Gross weight",
  dimensionsMm: "Size",
  measurementsMm: "Size",
  sizeMm: "Size",
  treatmentDisclosure: "Treatment",
  isMatchedSet: "Matched set",
  itemDescription: "Description",
  grlRating: "GRL Rating (%)",
};
const UNITS: Record<string, string> = {
  weightCarats: "ct",
  caratWeight: "ct",
  grossWeightGrams: "g",
  dimensionsMm: "mm",
  measurementsMm: "mm",
  sizeMm: "mm",
};

const label = (key: string) =>
  LABELS[key] ?? key.replace(/([A-Z])/g, (letter) => ` ${letter.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());

/** The month in words: 3/11 and 11/3 mean different days to different readers. */
function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

function formatValue(key: string, value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  const text = String(value);
  // Only after a number, and not when the laboratory typed the unit itself.
  return UNITS[key] && /\d\s*$/.test(text) ? `${text} ${UNITS[key]}` : text;
}

function details(result: VerificationResult): Array<[key: string, value: unknown]> {
  return Object.entries(recorded(result)).filter(
    ([key, value]) =>
      key !== "kind" && !(key === "quantity" && Number(value) === 1) && !(key === "isMatchedSet" && value === false),
  );
}

function headline(result: VerificationResult): { name: string; weight: string | null; line: string | null } {
  const all = recorded(result);
  const text = (key: string) => (typeof all[key] === "string" ? (all[key] as string) : null);
  const carats = all.weightCarats ?? all.caratWeight;
  const isDiamond = result.type === "DIAMOND_GRADING";
  return {
    name:
      text("variety") ??
      text("species") ??
      text("itemType") ??
      (isDiamond ? "Diamond" : text("pearlType")) ??
      "Certificate",
    weight: carats === undefined ? null : `${String(carats)} ct`,
    line: [text("shape"), text("color")].filter(Boolean).join(", ") || null,
  };
}

function StatusText({ result }: { result: VerificationResult }) {
  const { laboratory, issuedAt, revokedAt } = result;
  const name = <b>{laboratory?.name ?? "the laboratory"}</b>;
  const place = laboratory ? `, ${laboratory.country}` : "";
  switch (result.status) {
    case "VALID":
      return (
        <>
          Issued by {name}
          {place}
          {issuedAt && `, on ${formatDate(issuedAt)}`}.
        </>
      );
    case "AMENDED":
      return (
        <>
          This certificate has been amended. For the current version, ask {name}
          {place}.
        </>
      );
    case "SUPERSEDED":
      return (
        <>
          A newer certificate has replaced this one. For the new one, ask {name}
          {place}.
        </>
      );
    case "REVOKED":
      return (
        <>
          Revoked by {name}
          {place}
          {revokedAt && `, on ${formatDate(revokedAt)}`}. It is no longer valid.
        </>
      );
    case "CANCELLED":
      return (
        <>
          Cancelled. It is not valid. It was issued by {name}
          {place}
          {issuedAt && `, on ${formatDate(issuedAt)}`}.
        </>
      );
    default:
      return <>No certificate matches this number or code. Check it for typing mistakes, or contact the laboratory.</>;
  }
}

export function VerificationView({
  result,
  photos,
}: {
  result: VerificationResult;
  photos: Array<{ id: string; originalFilename: string; url: string | null }>;
}) {
  const { status } = result;
  const word = <h1 className={`check-word ${TONE[status]}`}>{WORD[status]}</h1>;
  const checked = <p className="check-soft">Checked just now in the laboratory’s own record.</p>;

  if (status === "NOT_FOUND") {
    return (
      <main className="check-message">
        {word}
        <p className="check-lead">
          <StatusText result={result} />
        </p>
        <a href="/verify" className="check-button">
          Try another number
        </a>
      </main>
    );
  }

  // Nothing about the stone for a revoked certificate: the API sends none,
  // and this makes sure of it.
  const shown = status !== "REVOKED";
  const stone = shown ? readStone(result) : { shape: null, colour: null, ratio: null };
  const plain = status !== "VALID" || !stone.shape || !stone.colour;
  const { name, weight, line } = headline(result);
  const rows = shown ? details(result) : [];
  const pictures = shown ? photos.filter((photo) => photo.url) : [];

  return (
    <main
      className={`check-result${status === "VALID" ? "" : " is-faded"}`}
      style={!plain ? ({ "--deep": stone.colour!.deep } as React.CSSProperties) : undefined}
    >
      <div className="check-status">
        {word}
        <p className="check-lead">
          <StatusText result={result} />
        </p>
        {checked}
      </div>

      <div className="check-stone">
        <StoneDrawing stone={stone} plain={plain} />
        <div>
          {shown && (
            <h2>
              {name}
              {weight && <span>{weight}</span>}
            </h2>
          )}
          {shown && line && <p>{line}</p>}
          <p className={shown ? undefined : "check-number"}>{result.certificateNumber}</p>
          {!shown && <p>The details of this certificate are no longer shown.</p>}
        </div>
      </div>

      <div className="check-details">
        {rows.length > 0 && (
          <>
            <h2>{status === "VALID" ? "Is this the one in your hand?" : "What the laboratory recorded"}</h2>
            {status === "VALID" && <p>Compare it with what the laboratory recorded.</p>}
            {result.type && <p className="check-soft">{CERTIFICATE_TYPE_LABELS[result.type] ?? result.type}</p>}
            <dl>
              {rows.map(([key, value]) => (
                <div key={key}>
                  <dt>{label(key)}</dt>
                  <dd>{formatValue(key, value)}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {pictures.length > 0 && (
          <>
            <h2>Photos</h2>
            <div className="check-photos">
              {pictures.map((photo, i) => (
                // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived S3 URL
                <img key={photo.id} src={photo.url!} alt={`Photo ${i + 1} from the laboratory`} />
              ))}
            </div>
          </>
        )}
        {!shown && (
          <>
            <h2>What to do now</h2>
            <p>Don’t rely on the printed certificate. Contact the laboratory if you have questions.</p>
          </>
        )}
        {!plain && (
          <p className="check-soft">
            The drawing shows the {stone.shape === "pearl" ? "kind of gem" : "recorded shape and colour"}. It is not a photo.
          </p>
        )}
      </div>

      <div className="check-trust">
        <h2>A photo or PDF proves nothing</h2>
        <p>
          Always scan the code or type the number yourself, at <b>gemlab.baza-boutique.com/verify</b>
        </p>
      </div>
    </main>
  );
}
