import { Injectable, Logger } from "@nestjs/common";
import { isEmail } from "class-validator";

const DEFAULT_RESEND_BASE_URL = "https://api.resend.com";

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

/**
 * Every setting the client e-mails read, from the environment only — never
 * from a request. While they are missing the feature reports "not set up on
 * this server", cannot be switched on, and issuing and handling behave
 * exactly as they did before it existed.
 */
@Injectable()
export class ClientEmailConfig {
  private readonly logger = new Logger(ClientEmailConfig.name);
  private warnedAboutOverride = false;

  get apiKey(): string {
    return process.env.RESEND_API_KEY?.trim() ?? "";
  }

  /** The bare address messages are sent from. The name in front of it is the
   * laboratory's own. Its domain has to be verified with the e-mail service. */
  get fromAddress(): string {
    return process.env.CLIENT_EMAIL_FROM?.trim() ?? "";
  }

  /** Base of the public check page; the certificate number is appended. No
   * localhost fallback here: a client must never receive such a link. */
  get verificationBaseUrl(): string {
    return trimTrailingSlash(process.env.PUBLIC_VERIFICATION_BASE_URL?.trim() ?? "");
  }

  missingSettings(): string[] {
    const missing: string[] = [];
    if (!this.apiKey) missing.push("RESEND_API_KEY");
    if (!isEmail(this.fromAddress)) missing.push("CLIENT_EMAIL_FROM");
    if (!this.verificationBaseUrl) missing.push("PUBLIC_VERIFICATION_BASE_URL");
    return missing;
  }

  isConfigured(): boolean {
    return this.missingSettings().length === 0;
  }

  /** Overridable ONLY so the automated tests and a local walkthrough can use
   * the in-repo stand-in. Ignored in production, where the key must never be
   * sent anywhere but to the real service. */
  get resendBaseUrl(): string {
    const override = process.env.RESEND_BASE_URL?.trim();
    if (!override) return DEFAULT_RESEND_BASE_URL;
    if (process.env.NODE_ENV === "production") {
      if (!this.warnedAboutOverride) {
        this.warnedAboutOverride = true;
        this.logger.warn("RESEND_BASE_URL is test-only and is ignored when NODE_ENV=production.");
      }
      return DEFAULT_RESEND_BASE_URL;
    }
    return trimTrailingSlash(override);
  }

  /** How long an automatic message waits for more certificates of the same
   * client before it goes. Also the time staff have to notice a mistake. */
  get collectMs(): number {
    const raw = process.env.CLIENT_EMAIL_DELAY_MINUTES?.trim();
    const minutes = raw ? Number(raw) : NaN;
    return (Number.isFinite(minutes) && minutes >= 0 && minutes <= 24 * 60 ? minutes : 10) * 60_000;
  }

  /** On by default; tests drive the worker explicitly. */
  get workerEnabled(): boolean {
    const raw = (process.env.CLIENT_EMAIL_WORKER_ENABLED ?? "").trim().toLowerCase();
    if (raw === "") return process.env.NODE_ENV !== "test";
    return !["0", "false", "no", "off"].includes(raw);
  }

  get workerPollMs(): number {
    const parsed = Number(process.env.CLIENT_EMAIL_POLL_MS);
    return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 15_000;
  }
}
