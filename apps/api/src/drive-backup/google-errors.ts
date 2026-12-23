/**
 * One error type for everything that can go wrong talking to Google, so
 * the worker can decide what to do from `kind` alone and the laboratory
 * sees a short, readable reason.
 *
 * Deliberately constructed from the HTTP status and Google's short
 * machine `reason`/`error` code ONLY. The response body, the request URL's
 * query string and the Authorization header are never copied into the
 * message — a Google error body can echo request details, and nothing
 * here may ever carry a token (docs/drive-backup.md "Security").
 */
export type GoogleErrorKind =
  /** OAuth: the refresh token no longer works (access revoked / expired). */
  | "INVALID_GRANT"
  /** 401 on an API call even after a fresh access token. */
  | "UNAUTHORIZED"
  /** 403 storageQuotaExceeded and friends: the Drive is full. */
  | "QUOTA"
  /** 403/429 rate limiting: back off and retry. */
  | "RATE_LIMIT"
  /** Any other 403. */
  | "FORBIDDEN"
  /** 404: the file/folder is gone (or was never visible to this grant). */
  | "NOT_FOUND"
  /** 5xx. */
  | "SERVER"
  /** No HTTP response at all: DNS, connection, timeout. */
  | "NETWORK"
  /** Anything else (4xx we did not expect, malformed response). */
  | "UNEXPECTED";

const QUOTA_REASONS = new Set(["storageQuotaExceeded", "teamDriveFileLimitExceeded", "quotaExceeded"]);
const RATE_LIMIT_REASONS = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "dailyLimitExceeded",
  "sharingRateLimitExceeded",
]);

const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,48}$/;

function safeCode(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_CODE.test(value) ? value : undefined;
}

export class GoogleApiError extends Error {
  constructor(
    public readonly kind: GoogleErrorKind,
    /** Short sentence safe to store and show to laboratory staff. */
    public readonly userMessage: string,
    public readonly httpStatus?: number,
    public readonly reason?: string,
  ) {
    super(userMessage);
    this.name = "GoogleApiError";
  }

  /** True when trying again later can plausibly succeed without anyone
   * doing anything. */
  get retryable(): boolean {
    return this.kind !== "INVALID_GRANT";
  }
}

/** Extracts Google's short machine code from either error shape:
 * OAuth `{ "error": "invalid_grant" }` or
 * API `{ "error": { "errors": [{ "reason": "storageQuotaExceeded" }] } }`. */
export function extractGoogleReason(body: unknown): string | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const error = (body as { error?: unknown }).error;
  if (typeof error === "string") {
    return safeCode(error);
  }
  if (error && typeof error === "object") {
    const errors = (error as { errors?: unknown }).errors;
    if (Array.isArray(errors) && errors.length > 0) {
      const reason = safeCode((errors[0] as { reason?: unknown })?.reason);
      if (reason) {
        return reason;
      }
    }
    return safeCode((error as { status?: unknown }).status);
  }
  return undefined;
}

/** Maps an HTTP status + Google reason code to a GoogleApiError. `what`
 * is a short description of the action ("create folder", "upload file"). */
export function classifyGoogleResponse(status: number, body: unknown, what: string): GoogleApiError {
  const reason = extractGoogleReason(body);

  if (reason === "invalid_grant") {
    return new GoogleApiError(
      "INVALID_GRANT",
      "Google Drive access was revoked or has expired. Reconnect Google Drive to resume backups.",
      status,
      reason,
    );
  }
  if (status === 401) {
    return new GoogleApiError("UNAUTHORIZED", `Google did not accept the access token (${what}).`, status, reason);
  }
  if (status === 403 || status === 429) {
    if (reason && QUOTA_REASONS.has(reason)) {
      return new GoogleApiError(
        "QUOTA",
        "Google Drive storage is full. Free up space in the connected Google account, then retry.",
        status,
        reason,
      );
    }
    if (status === 429 || (reason && RATE_LIMIT_REASONS.has(reason))) {
      return new GoogleApiError(
        "RATE_LIMIT",
        "Google Drive is limiting requests right now. The backup will be retried automatically.",
        status,
        reason,
      );
    }
    return new GoogleApiError(
      "FORBIDDEN",
      `Google Drive refused the request (${what}${reason ? `: ${reason}` : ""}).`,
      status,
      reason,
    );
  }
  if (status === 404) {
    return new GoogleApiError("NOT_FOUND", `Google Drive could not find the item (${what}).`, status, reason);
  }
  if (status >= 500) {
    return new GoogleApiError(
      "SERVER",
      `Google Drive is temporarily unavailable (HTTP ${status}). The backup will be retried automatically.`,
      status,
      reason,
    );
  }
  return new GoogleApiError(
    "UNEXPECTED",
    `Google Drive returned an unexpected response (HTTP ${status}${reason ? `, ${reason}` : ""}; ${what}).`,
    status,
    reason,
  );
}

export function networkError(what: string, timedOut: boolean): GoogleApiError {
  return new GoogleApiError(
    "NETWORK",
    timedOut
      ? `Google Drive did not respond in time (${what}). The backup will be retried automatically.`
      : `Could not reach Google Drive (${what}). The backup will be retried automatically.`,
  );
}
