import type {
  Certificate,
  CertificatePreviewResponse,
  CertificateRevocationReasonCategory,
  CertificateType,
  CertificateVerificationStats,
  Customer,
  Gemstone,
  IssuedCertificateListResponse,
  IssuedCertificateRow,
  JewelleryItem,
  Laboratory,
  LaboratorySignature,
  Sample,
} from "./types";
// Added for Find & Reprint (appended, not merged into the import block
// above, to avoid colliding with a parallel edit to that same block).
import type { CertificatePrintHistory, CertificateSearchResponse } from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";
const TOKEN_STORAGE_KEY = "gemlabos.accessToken";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Machine-readable reason, when the API gives one. */
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Browser storage can be unavailable (private mode); the session simply
    // won't persist across reloads.
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Nothing to clean up if storage was never available.
  }
}

/** Reads the `permissions` claim out of the stored JWT, purely to decide
 * whether to show a button that would otherwise 403 (e.g. Revoke, Owner/
 * Admin only) — this is a UI convenience, NOT an access-control boundary:
 * the server's own PermissionGuard is what actually enforces it on every
 * request, same as nav-link visibility never being the real gate. No
 * signature verification, since nothing here is a trust decision. */
export function getCurrentPermissions(): string[] {
  const token = getToken();
  if (!token) return [];
  try {
    const [, payload] = token.split(".");
    const decoded = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return Array.isArray(decoded.permissions) ? decoded.permissions : [];
  } catch {
    return [];
  }
}

export function hasPermission(permission: string): boolean {
  return getCurrentPermissions().includes(permission);
}

async function authFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(res.status, body.message ?? `Request failed with status ${res.status}`, body.code);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export async function login(
  laboratorySlug: string,
  email: string,
  password: string,
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ laboratorySlug, email, password }),
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(res.status, body.message ?? "Login failed");
  }

  const data = await res.json();
  setToken(data.accessToken);
}

export function fetchMyLaboratory(): Promise<Laboratory> {
  return authFetch<Laboratory>("/laboratory/me");
}

export async function fetchLaboratorySignature(): Promise<LaboratorySignature | null> {
  const res = await authFetch<{ signature: LaboratorySignature | null }>("/laboratory/signature");
  return res.signature;
}

export async function uploadLaboratorySignature(file: File): Promise<LaboratorySignature | null> {
  const token = getToken();
  const formData = new FormData();
  formData.append("file", file);
  // No Content-Type header here — the browser sets the multipart
  // boundary itself; authFetch's default JSON Content-Type would break
  // the upload if applied to a FormData body.
  const res = await fetch(`${API_BASE_URL}/laboratory/signature`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: formData,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(res.status, body.message ?? `Request failed with status ${res.status}`);
  }
  const data: { signature: LaboratorySignature | null } = await res.json();
  return data.signature;
}

export function deleteLaboratorySignature(): Promise<{ removed: boolean }> {
  return authFetch<{ removed: boolean }>("/laboratory/signature", { method: "DELETE" });
}

export function fetchSamples(): Promise<Sample[]> {
  return authFetch<Sample[]>("/samples");
}

export function registerSample(input: { customerId?: string; description: string }): Promise<Sample> {
  return authFetch<Sample>("/samples", { method: "POST", body: JSON.stringify(input) });
}

export function setSampleCustomer(sampleId: string, customerId: string): Promise<Sample> {
  return authFetch<Sample>(`/samples/${sampleId}/customer`, { method: "PUT", body: JSON.stringify({ customerId }) });
}

export function fetchGemstones(sampleId?: string): Promise<Gemstone[]> {
  const query = sampleId ? `?sampleId=${encodeURIComponent(sampleId)}` : "";
  return authFetch<Gemstone[]>(`/gemstones${query}`);
}

export function registerGemstone(input: {
  sampleId: string;
  species: string;
  variety?: string;
  color?: string;
  shape?: string;
  weightCarats?: number;
  notes?: string;
}): Promise<Gemstone> {
  return authFetch<Gemstone>("/gemstones", { method: "POST", body: JSON.stringify(input) });
}

export function fetchJewelleryItems(sampleId?: string): Promise<JewelleryItem[]> {
  const query = sampleId ? `?sampleId=${encodeURIComponent(sampleId)}` : "";
  return authFetch<JewelleryItem[]>(`/jewellery-items${query}`);
}

export function registerJewelleryItem(input: {
  sampleId: string;
  itemType?: string;
  metalType?: string;
  grossWeightGrams?: number;
  description: string;
  notes?: string;
}): Promise<JewelleryItem> {
  return authFetch<JewelleryItem>("/jewellery-items", { method: "POST", body: JSON.stringify(input) });
}

export function fetchCustomers(): Promise<Customer[]> {
  return authFetch<Customer[]>("/customers");
}

export function createCustomer(input: {
  type?: string;
  fullName?: string;
  companyName?: string;
  country: string;
  email?: string;
  phone?: string;
  notes?: string;
}): Promise<Customer> {
  return authFetch<Customer>("/customers", { method: "POST", body: JSON.stringify(input) });
}

/** null clears a field; a field left out is unchanged. */
export function updateCustomer(
  id: string,
  input: {
    type?: string;
    fullName?: string | null;
    companyName?: string | null;
    country?: string;
    email?: string | null;
    phone?: string | null;
    certificateEmails?: boolean;
  },
): Promise<Customer> {
  return authFetch<Customer>(`/customers/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function fetchCertificates(): Promise<Certificate[]> {
  return authFetch<Certificate[]>("/certificates");
}

export function createCertificateDraft(input: {
  type: CertificateType;
  gemstoneId?: string;
  jewelleryItemId?: string;
  data: Record<string, unknown>;
}): Promise<Certificate> {
  return authFetch<Certificate>("/certificates", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** `certificateNumber` is optional: leave it out (or blank) and the
 * laboratory's own sequence allocates the number, as it always has. */
/** `styleIds`: which of the laboratory's own designs to issue it in; left
 * out, every approved one. */
export function issueCertificate(id: string, certificateNumber?: string, styleIds?: string[]): Promise<Certificate> {
  const trimmed = certificateNumber?.trim();
  return authFetch<Certificate>(`/certificates/${id}/issue`, {
    method: "POST",
    body: JSON.stringify({ ...(trimmed ? { certificateNumber: trimmed } : {}), ...(styleIds ? { styleIds } : {}) }),
  });
}

export function fetchCertificate(id: string): Promise<Certificate> {
  return authFetch<Certificate>(`/certificates/${id}`);
}

/** Backs the "QR Management" per-certificate detail/analytics page. */
export function fetchCertificateVerificationStats(id: string): Promise<CertificateVerificationStats> {
  return authFetch<CertificateVerificationStats>(`/certificates/${id}/verification-events`);
}

/** Backs the certificate "Preview" screen — works for a DRAFT certificate
 * (before issuance) as well as an ISSUED one. */
export function fetchCertificatePreview(id: string): Promise<CertificatePreviewResponse> {
  return authFetch<CertificatePreviewResponse>(`/certificates/${id}/preview`);
}

/** Backs the "Find & Reprint" screen — tenant-scoped, case-insensitive
 * substring search over the certificate number and reference number.
 * `q` must be at least 3 characters (enforced server-side too). */
export function searchCertificates(q: string): Promise<CertificateSearchResponse> {
  return authFetch<CertificateSearchResponse>(`/certificates/search?q=${encodeURIComponent(q)}`);
}

/** Logged by the Preview screen right before it opens the print dialog on
 * an ISSUED certificate — best-effort; a failed call must not block
 * printing (the caller catches/logs, never surfaces this to the user). */
export function recordCertificatePrintEvent(
  id: string,
  input: { layouts: string[]; includedTerms: boolean },
): Promise<void> {
  return authFetch<void>(`/certificates/${id}/print-events`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** "Printed N times · last on <date> by <name>" — shown on both Find &
 * Reprint's result view and the Preview screen's header for an ISSUED
 * certificate. */
export function fetchCertificatePrintHistory(id: string): Promise<CertificatePrintHistory> {
  return authFetch<CertificatePrintHistory>(`/certificates/${id}/print-events`);
}

/** Issued Certificates list — Issued -> Printed -> Checked -> Dispatched.
 * Its own tiny API surface, separate from every other certificate
 * function above (see `/dashboard/certificates/issued`). */
export function fetchIssuedCertificates(params?: {
  stage?: string;
  q?: string;
}): Promise<IssuedCertificateListResponse> {
  const search = new URLSearchParams();
  if (params?.stage) search.set("stage", params.stage);
  if (params?.q) search.set("q", params.q);
  const qs = search.toString();
  return authFetch<IssuedCertificateListResponse>(`/issued-certificates${qs ? `?${qs}` : ""}`);
}

export function fetchIssuedCertificate(id: string): Promise<IssuedCertificateRow> {
  return authFetch<IssuedCertificateRow>(`/issued-certificates/${id}`);
}

export function checkIssuedCertificate(id: string, note?: string): Promise<IssuedCertificateRow> {
  return authFetch<IssuedCertificateRow>(`/issued-certificates/${id}/check`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function dispatchIssuedCertificate(id: string, note?: string): Promise<IssuedCertificateRow> {
  return authFetch<IssuedCertificateRow>(`/issued-certificates/${id}/dispatch`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function reportIssuedCertificateProblem(id: string, note: string): Promise<IssuedCertificateRow> {
  return authFetch<IssuedCertificateRow>(`/issued-certificates/${id}/problem`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

/** Final and irreversible — see CertificateService.revoke. Owner/Admin
 * only (`certificate:revoke`); the server 403s anyone else regardless of
 * what the UI shows. */
export function revokeCertificate(
  id: string,
  reasonCategory: CertificateRevocationReasonCategory,
  reason: string,
): Promise<Certificate> {
  return authFetch<Certificate>(`/certificates/${id}/revoke`, {
    method: "POST",
    body: JSON.stringify({ reasonCategory, reason }),
  });
}

/* ---------- Partner API v1: access keys and certification requests ---------- */

import type {
  AcceptPartnerSubmissionInput,
  IssuedPartnerCredential,
  PartnerCredential,
  PartnerScope,
  PartnerSubmission,
  PartnerSubmissionStatus,
} from "./types";

/** Permissions carried by the signed-in user's token. Used only to decide
 * what to *show* — every route checks the permission again on the server. */
export function currentPermissions(): string[] {
  const token = getToken();
  if (!token) return [];
  try {
    const payload = token.split(".")[1];
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const parsed = JSON.parse(json) as { permissions?: unknown };
    return Array.isArray(parsed.permissions) ? parsed.permissions.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function fetchPartnerCredentials(): Promise<PartnerCredential[]> {
  return authFetch<PartnerCredential[]>("/partner-credentials");
}

/** The response is the only time the raw key is ever returned. */
export function issuePartnerCredential(input: { name: string; scopes: PartnerScope[] }): Promise<IssuedPartnerCredential> {
  return authFetch<IssuedPartnerCredential>("/partner-credentials", { method: "POST", body: JSON.stringify(input) });
}

/** A second key for the same partner: it keeps that partner's request
 * history. The existing key keeps working until it is revoked. */
export function issueReplacementPartnerCredential(id: string): Promise<IssuedPartnerCredential> {
  return authFetch<IssuedPartnerCredential>(`/partner-credentials/${id}/replacement`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function revokePartnerCredential(id: string): Promise<PartnerCredential> {
  return authFetch<PartnerCredential>(`/partner-credentials/${id}`, { method: "DELETE" });
}

export function fetchPartnerSubmissions(status?: PartnerSubmissionStatus): Promise<PartnerSubmission[]> {
  return authFetch<PartnerSubmission[]>(`/partner-submissions${status ? `?status=${status}` : ""}`);
}

export function acceptPartnerSubmission(id: string, input: AcceptPartnerSubmissionInput): Promise<PartnerSubmission> {
  return authFetch<PartnerSubmission>(`/partner-submissions/${id}/accept`, { method: "POST", body: JSON.stringify(input) });
}

export function rejectPartnerSubmission(id: string, reason: string): Promise<PartnerSubmission> {
  return authFetch<PartnerSubmission>(`/partner-submissions/${id}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

/* ---------- Plan allowance (docs/subscription-plans.md) ---------- */

import type { CertificateAllowance } from "./types";

/** How many certificates this laboratory has issued this month, and how many
 * its plan allows. */
export function fetchCertificateAllowance(): Promise<CertificateAllowance> {
  return authFetch<CertificateAllowance>("/laboratory/certificate-allowance");
}
