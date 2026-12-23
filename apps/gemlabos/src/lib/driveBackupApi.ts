/**
 * Client for the Google Drive backup endpoints (docs/drive-backup.md).
 * Same conventions as lib/api.ts — the staff bearer token from browser
 * storage, `ApiError` with the server's message — kept in its own file so
 * the feature is self-contained.
 */
import { ApiError, getToken } from "./api";
import type { CertificateStatus, CertificateType } from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";

export type DriveConnectionStatus = "ACTIVE" | "NEEDS_RECONNECT";
export type CertificateBackupStatus = "PENDING" | "IN_PROGRESS" | "DONE" | "FAILED" | "NEEDS_RECONNECT";

export interface DriveConnection {
  status: DriveConnectionStatus;
  googleAccountEmail: string;
  connectedAt: string;
  statusChangedAt: string;
  folderUrl: string | null;
  lastError: string | null;
}

export interface DriveBackupSummary {
  issued: number;
  backedUp: number;
  backedUpWithoutPdf: number;
  waiting: number;
  needsReconnect: number;
  failed: number;
  notBackedUp: number;
}

export interface DriveBackupStatus {
  /** False when the server has no Google credentials configured. */
  configured: boolean;
  notConfiguredMessage: string | null;
  connection: DriveConnection | null;
  summary: DriveBackupSummary;
  /** Why PDF copies cannot be produced right now, or null when they can. */
  pdfUnavailableReason: string | null;
  /** Whether the signed-in user may connect, disconnect, retry, back up all. */
  canManage: boolean;
}

export interface CertificateBackup {
  status: CertificateBackupStatus;
  attempts: number;
  lastError: string | null;
  warning: string | null;
  nextAttemptAt: string | null;
  lastBackedUpAt: string | null;
  fileCount: number;
  folderUrl: string | null;
}

export interface BackupCertificateRow {
  id: string;
  certificateNumber: string;
  type: CertificateType;
  status: CertificateStatus;
  issuedAt: string | null;
  backup: CertificateBackup | null;
}

async function request<T>(path: string, method: "GET" | "POST" | "DELETE" = "GET"): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(res.status, body.message ?? `Request failed with status ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function fetchDriveBackupStatus(): Promise<DriveBackupStatus> {
  return request("/drive-backup/status");
}

export function fetchBackupCertificates(): Promise<{ limit: number; certificates: BackupCertificateRow[] }> {
  return request("/drive-backup/certificates");
}

/** Returns the Google consent page to send the browser to. */
export function startDriveConnect(): Promise<{ authorizationUrl: string }> {
  return request("/drive-backup/connect", "POST");
}

export function disconnectDrive(): Promise<{ disconnected: boolean; revokedAtGoogle: boolean }> {
  return request("/drive-backup/connection", "DELETE");
}

export function backUpAllMissing(): Promise<{ queued: number }> {
  return request("/drive-backup/backup-all", "POST");
}

export function retryCertificateBackup(certificateId: string): Promise<CertificateBackup> {
  return request(`/drive-backup/certificates/${encodeURIComponent(certificateId)}/retry`, "POST");
}
