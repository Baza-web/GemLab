// Every caller is a Server Component, so these requests leave the web
// server, not the visitor's browser. API_INTERNAL_BASE_URL (read at
// runtime, production only — see DEPLOY.md) lets them go straight to the
// API over the private network instead of out through the public hostname
// and back in. Unset: the public URL, as before.
const API_BASE_URL =
  process.env.API_INTERNAL_BASE_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";

export type VerificationResultStatus =
  | "VALID"
  | "AMENDED"
  | "SUPERSEDED"
  | "REVOKED"
  | "CANCELLED"
  | "NOT_FOUND";

export interface VerificationResult {
  status: VerificationResultStatus;
  certificateNumber?: string;
  type?: string;
  issuedAt?: string;
  laboratory?: { name: string; logoUrl: string | null; primaryColor: string | null; country: string };
  subject?: Record<string, unknown>;
  data?: Record<string, unknown>;
  photos?: Array<{ id: string; originalFilename: string }>;
  /** REVOKED only — when the laboratory withdrew it. Never a reason or
   * who revoked it: the public page shows only that it was withdrawn,
   * and when. See PublicVerifyService.recordAndBuild's REVOKED branch. */
  revokedAt?: string;
}

/** An unknown certificate is a normal answer (NOT_FOUND). Anything else that is
 * not OK, such as too many checks at once, is no answer at all: throw, so
 * verify/error.tsx says so instead of the page showing an empty result. */
async function readResult(res: Response): Promise<VerificationResult> {
  if (!res.ok) throw new Error(`Certificate check answered ${res.status}`);
  return (await res.json()) as VerificationResult;
}

/** Every call uses `cache: "no-store"` — the verification contract
 * (docs/qr-verification.md) requires re-querying the live record on every
 * render; a cached "VALID" is exactly the "pasted static trust seal" the
 * industry treats as worthless. */
export async function verifyByCertificateNumber(certificateNumber: string): Promise<VerificationResult> {
  const res = await fetch(`${API_BASE_URL}/public/verify/${encodeURIComponent(certificateNumber)}`, {
    cache: "no-store",
  });
  return readResult(res);
}

export async function verifyByQrToken(token: string): Promise<VerificationResult> {
  const res = await fetch(`${API_BASE_URL}/public/verify/qr/${encodeURIComponent(token)}`, {
    cache: "no-store",
  });
  return readResult(res);
}

export async function fetchPhotoUrl(certificateNumber: string, documentId: string): Promise<string | null> {
  const res = await fetch(
    `${API_BASE_URL}/public/verify/${encodeURIComponent(certificateNumber)}/photos/${encodeURIComponent(documentId)}`,
    { cache: "no-store" },
  );
  if (!res.ok) return null;
  const body = (await res.json()) as { url: string };
  return body.url;
}
