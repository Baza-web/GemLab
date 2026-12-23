/** Connect / disconnect Google Drive, "Back up all missing", per-row
 * "Retry". Granted to the Laboratory Owner only (docs/permission-matrix.md). */
export const DRIVE_BACKUP_MANAGE_PERMISSION = "driveBackup:manage";

/** Seeing the connection and backup status needs nothing new: anyone who
 * may view certificates may see whether they are backed up. */
export const DRIVE_BACKUP_READ_PERMISSION = "certificate:read";

/** Fixed, enumerable outcome codes the OAuth callback may put in its
 * redirect to GemlabOS. Never free text and never anything from Google's
 * response or the request. */
export const DRIVE_CALLBACK_REASONS = [
  "denied",
  "invalid_state",
  "not_allowed",
  "exchange_failed",
  "no_refresh_token",
  "scope_missing",
  "not_configured",
] as const;
export type DriveCallbackReason = (typeof DRIVE_CALLBACK_REASONS)[number];

export const OAUTH_STATE_TTL_SECONDS = 10 * 60;
export const RENDER_TOKEN_TTL_SECONDS = 60;
