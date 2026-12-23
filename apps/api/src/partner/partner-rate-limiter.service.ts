import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export const PARTNER_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_PARTNER_RATE_LIMIT_PER_MINUTE = 60;

export interface PartnerRateLimitDecision {
  allowed: boolean;
  /** Whole seconds until the next request would be accepted (0 when allowed). */
  retryAfterSeconds: number;
}

/**
 * Per-credential request limit for the Partner API (docs/partner-api.md
 * "Limits": 60 requests/minute per key). A sliding window over the
 * timestamps of the requests that were let through: the 61st request
 * inside any 60-second span is refused, and a refused request does not
 * itself count, so a client that backs off for `Retry-After` seconds is
 * always let back in.
 *
 * Deliberately in-process (no Redis dependency exists in this API yet, and
 * the documented deployment runs a single API container). If the API is
 * ever run as several replicas, each replica would count separately — move
 * this map to shared storage before doing that.
 */
@Injectable()
export class PartnerRateLimiter {
  readonly limit: number;
  private readonly hitsByCredential = new Map<string, number[]>();

  constructor(config: ConfigService) {
    const configured = Number(config.get<string>("PARTNER_RATE_LIMIT_PER_MINUTE"));
    this.limit =
      Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_PARTNER_RATE_LIMIT_PER_MINUTE;
  }

  consume(credentialId: string, now: number = Date.now()): PartnerRateLimitDecision {
    const windowStart = now - PARTNER_RATE_LIMIT_WINDOW_MS;
    const hits = (this.hitsByCredential.get(credentialId) ?? []).filter((at) => at > windowStart);

    if (hits.length >= this.limit) {
      this.hitsByCredential.set(credentialId, hits);
      const oldest = hits[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + PARTNER_RATE_LIMIT_WINDOW_MS - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }

    hits.push(now);
    this.hitsByCredential.set(credentialId, hits);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Forgets recorded requests — for one credential, or all of them. Used
   * by the e2e suites so one test's traffic doesn't throttle the next. */
  reset(credentialId?: string): void {
    if (credentialId) {
      this.hitsByCredential.delete(credentialId);
    } else {
      this.hitsByCredential.clear();
    }
  }
}
