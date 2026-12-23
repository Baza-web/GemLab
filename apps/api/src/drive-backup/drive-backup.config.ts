import { Injectable, Logger } from "@nestjs/common";
import { existsSync } from "fs";

/** The only scopes ever requested. `drive.file` limits the app to files
 * and folders it created itself in the laboratory's Drive — it cannot
 * list, read or touch anything else there. `openid email` is only used to
 * show which Google account is connected. */
export const DRIVE_OAUTH_SCOPES = ["https://www.googleapis.com/auth/drive.file", "openid", "email"] as const;

/** Path of the OAuth redirect endpoint, relative to the API origin. The
 * value of GOOGLE_DRIVE_REDIRECT_URI (and the "Authorised redirect URI"
 * registered in Google Cloud) must be the public API origin + this path. */
export const DRIVE_OAUTH_CALLBACK_PATH = "/api/v1/drive-backup/oauth/callback";

const DEFAULT_GOOGLE_ACCOUNTS_BASE_URL = "https://accounts.google.com";
const DEFAULT_GOOGLE_OAUTH2_BASE_URL = "https://oauth2.googleapis.com";
const DEFAULT_GOOGLE_APIS_BASE_URL = "https://www.googleapis.com";

export interface GoogleEndpoints {
  /** `${accountsBaseUrl}/o/oauth2/v2/auth` — where the browser is sent to consent. */
  accountsBaseUrl: string;
  /** `${oauth2BaseUrl}/token` and `/revoke`. */
  oauth2BaseUrl: string;
  /** `${apisBaseUrl}/drive/v3/...` and `/upload/drive/v3/...`. */
  apisBaseUrl: string;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

/**
 * Every setting the Drive backup feature reads, in one place, read from
 * the environment only — never from a request. When the Google settings
 * are missing the feature reports "not configured on this server" and the
 * rest of the application (issuing included) behaves exactly as it did
 * before this module existed.
 */
@Injectable()
export class DriveBackupConfig {
  private readonly logger = new Logger(DriveBackupConfig.name);
  private warnedAboutKey = false;
  private warnedAboutOverrides = false;

  get clientId(): string {
    return process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  }

  get clientSecret(): string {
    return process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  }

  get redirectUri(): string {
    return process.env.GOOGLE_DRIVE_REDIRECT_URI?.trim() ?? "";
  }

  /** Fixed post-callback redirect target. The callback never redirects to
   * anything taken from the request. */
  get gemlabosBaseUrl(): string {
    return trimTrailingSlash(process.env.GEMLABOS_BASE_URL?.trim() ?? "");
  }

  /** 32 random bytes, base64. Returns null when absent or malformed. */
  get tokenEncryptionKey(): Buffer | null {
    const raw = process.env.DRIVE_TOKEN_ENCRYPTION_KEY?.trim();
    if (!raw) {
      return null;
    }
    const key = Buffer.from(raw, "base64");
    if (key.length !== 32) {
      if (!this.warnedAboutKey) {
        this.warnedAboutKey = true;
        this.logger.warn(
          "DRIVE_TOKEN_ENCRYPTION_KEY is set but does not decode to exactly 32 bytes — Google Drive backup stays disabled. Generate one with: openssl rand -base64 32",
        );
      }
      return null;
    }
    return key;
  }

  /** Why the feature is unavailable, or null when it is fully configured. */
  missingSettings(): string[] {
    const missing: string[] = [];
    if (!this.clientId) missing.push("GOOGLE_CLIENT_ID");
    if (!this.clientSecret) missing.push("GOOGLE_CLIENT_SECRET");
    if (!this.redirectUri) missing.push("GOOGLE_DRIVE_REDIRECT_URI");
    if (!this.tokenEncryptionKey) missing.push("DRIVE_TOKEN_ENCRYPTION_KEY");
    if (!this.gemlabosBaseUrl) missing.push("GEMLABOS_BASE_URL");
    return missing;
  }

  isConfigured(): boolean {
    return this.missingSettings().length === 0;
  }

  /**
   * Google's endpoints. Overridable ONLY so the automated tests (and a
   * local end-to-end run) can point at the in-repo fake Google server —
   * this sandbox cannot reach the real one. The overrides are ignored when
   * NODE_ENV=production: a production process only ever talks to Google.
   */
  get google(): GoogleEndpoints {
    const overrides = {
      accountsBaseUrl: process.env.GOOGLE_ACCOUNTS_BASE_URL?.trim(),
      oauth2BaseUrl: process.env.GOOGLE_OAUTH2_BASE_URL?.trim(),
      apisBaseUrl: process.env.GOOGLE_APIS_BASE_URL?.trim(),
    };
    const anyOverride = Object.values(overrides).some(Boolean);
    if (anyOverride && process.env.NODE_ENV === "production") {
      if (!this.warnedAboutOverrides) {
        this.warnedAboutOverrides = true;
        this.logger.warn(
          "GOOGLE_*_BASE_URL overrides are test-only and are ignored when NODE_ENV=production.",
        );
      }
      return {
        accountsBaseUrl: DEFAULT_GOOGLE_ACCOUNTS_BASE_URL,
        oauth2BaseUrl: DEFAULT_GOOGLE_OAUTH2_BASE_URL,
        apisBaseUrl: DEFAULT_GOOGLE_APIS_BASE_URL,
      };
    }
    return {
      accountsBaseUrl: trimTrailingSlash(overrides.accountsBaseUrl || DEFAULT_GOOGLE_ACCOUNTS_BASE_URL),
      oauth2BaseUrl: trimTrailingSlash(overrides.oauth2BaseUrl || DEFAULT_GOOGLE_OAUTH2_BASE_URL),
      apisBaseUrl: trimTrailingSlash(overrides.apisBaseUrl || DEFAULT_GOOGLE_APIS_BASE_URL),
    };
  }

  // --- PDF renderer -------------------------------------------------------

  /** Chromium/Chrome executable used to print the certificate layouts. */
  get chromiumPath(): string {
    return process.env.CHROMIUM_PATH?.trim() ?? "";
  }

  /** Where the worker's browser loads GemlabOS's render-only route from.
   * Environment only — never derived from a request. */
  get renderBaseUrl(): string {
    return trimTrailingSlash(process.env.RENDER_BASE_URL?.trim() ?? "");
  }

  /** Chromium refuses to start its sandbox as root (the usual situation in
   * a container). Opt-in, because it is a deliberate deployment choice. */
  get chromiumNoSandbox(): boolean {
    return ["1", "true", "yes"].includes((process.env.CHROMIUM_NO_SANDBOX ?? "").trim().toLowerCase());
  }

  /** Extra origins (comma-separated) the render browser may load from, on
   * top of RENDER_BASE_URL, the object-storage endpoint and Google Fonts —
   * e.g. the host of a laboratory logo served from a CDN. */
  get renderExtraAllowedOrigins(): string[] {
    return (process.env.RENDER_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }

  /** Null when the renderer can be used, otherwise the reason it cannot —
   * shown to the laboratory as part of a partial-backup status. */
  rendererUnavailableReason(): string | null {
    if (!this.chromiumPath || !this.renderBaseUrl) {
      return "renderer not configured";
    }
    if (!existsSync(this.chromiumPath)) {
      return "renderer not configured (CHROMIUM_PATH does not exist)";
    }
    return null;
  }

  // --- Worker -------------------------------------------------------------

  /** The scheduled worker is on by default; tests drive it explicitly. */
  get workerEnabled(): boolean {
    const raw = (process.env.DRIVE_BACKUP_WORKER_ENABLED ?? "").trim().toLowerCase();
    if (raw === "") {
      return process.env.NODE_ENV !== "test";
    }
    return !["0", "false", "no", "off"].includes(raw);
  }

  get workerPollMs(): number {
    const parsed = Number(process.env.DRIVE_BACKUP_POLL_MS);
    return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 15_000;
  }

  /** Base used for certificate verification links written into the backup
   * (same variable the rest of the platform documents in .env.example). */
  get publicVerificationBaseUrl(): string {
    return trimTrailingSlash(process.env.PUBLIC_VERIFICATION_BASE_URL?.trim() || "http://localhost:3000/verify");
  }
}
