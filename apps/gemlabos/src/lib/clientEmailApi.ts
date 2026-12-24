/**
 * Client for the e-mails a laboratory sends to its own clients
 * (docs/client-emails.md). Same conventions as lib/driveBackupApi.ts.
 */
import { ApiError, getToken } from "./api";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";
/** The server answers for at most this many certificates at a time. */
const STATUS_BATCH = 100;

export type ClientEmailAudience = "TRADE" | "ALL";
export type ClientEmailReadyTrigger = "ISSUED" | "CHECKED";
export type ClientEmailKind = "READY" | "DISPATCHED";
export type ClientEmailState = "PENDING" | "SENDING" | "SENT" | "FAILED" | "SKIPPED";

export interface ClientEmailSettings {
  enabled: boolean;
  audience: ClientEmailAudience;
  readyTrigger: ClientEmailReadyTrigger;
  sendOnDispatch: boolean;
  replyToEmail: string | null;
}

export interface ClientEmailSettingsResponse {
  /** False while the server has no e-mail service set up. */
  configured: boolean;
  fromAddress: string | null;
  waitMinutes: number;
  settings: ClientEmailSettings;
  reach: { clients: number; TRADE: number; ALL: number };
  lastDays: { days: number; sent: number; waiting: number; failed: number; notSent: number };
}

export interface ClientEmailRecord {
  id: string;
  kind: ClientEmailKind;
  status: ClientEmailState;
  manual: boolean;
  toEmail: string | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface CertificateClient {
  certificateId: string;
  client: { id: string; name: string; email: string | null } | null;
  /** The intake record the client belongs to. */
  sampleNumber: string | null;
  blocked: string | null;
  /** Newest first. */
  emails: ClientEmailRecord[];
}

export interface CertificateClientsResponse {
  enabled: boolean;
  certificates: CertificateClient[];
}

async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE_URL}/client-emails${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const answer = await res.json().catch(() => ({}));
    const message = Array.isArray(answer.message) ? answer.message.join(". ") : answer.message;
    throw new ApiError(res.status, message ?? `Request failed with status ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function fetchClientEmailSettings(): Promise<ClientEmailSettingsResponse> {
  return call("/settings");
}

export function saveClientEmailSettings(settings: ClientEmailSettings): Promise<ClientEmailSettingsResponse> {
  return call("/settings", "PUT", settings);
}

export function fetchClientEmailPreview(kind: ClientEmailKind): Promise<{ subject: string; html: string }> {
  return call(`/preview?kind=${kind}`);
}

export function sendClientEmailTest(): Promise<{ sentTo: string }> {
  return call("/test", "POST");
}

export async function fetchCertificateClients(ids: string[]): Promise<CertificateClientsResponse> {
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += STATUS_BATCH) batches.push(ids.slice(i, i + STATUS_BATCH));
  const answers = await Promise.all(
    batches.map((batch) => call<CertificateClientsResponse>(`/certificates?ids=${batch.map(encodeURIComponent).join(",")}`)),
  );
  return {
    enabled: answers.some((a) => a.enabled),
    certificates: answers.flatMap((a) => a.certificates),
  };
}

export function sendClientEmailNow(certificateId: string): Promise<CertificateClientsResponse> {
  return call(`/certificates/${encodeURIComponent(certificateId)}/send`, "POST");
}
