import { Injectable } from "@nestjs/common";

export const TRIAL_DAYS = 14;
/** One per laboratory. */
export const STARTER_PACK = { certificates: 5, amountCents: 100, currency: "usd" } as const;

/** Card payment is off unless BILLING_ENABLED is "true", and a live key is
 * refused unless BILLING_LIVE_PAYMENTS is "true" as well, so real money can
 * never move because a key was swapped (docs/billing.md). Read per call: tests and the
 * container set the environment before the first request. */
@Injectable()
export class BillingConfig {
  get secretKey(): string {
    return process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  }

  get webhookSecret(): string {
    return process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  }

  get apiBase(): string {
    return process.env.STRIPE_API_BASE?.trim() || "https://api.stripe.com/v1";
  }

  /** The staff app's address: Stripe sends people back here. */
  get appBase(): string {
    return (process.env.GEMLABOS_BASE_URL?.trim() ?? "").replace(/\/+$/, "");
  }

  get testMode(): boolean {
    return /^(sk|rk)_test_/.test(this.secretKey);
  }

  get enabled(): boolean {
    if (process.env.BILLING_ENABLED !== "true" || !this.appBase) return false;
    return this.testMode || (/^(sk|rk)_live_/.test(this.secretKey) && process.env.BILLING_LIVE_PAYMENTS === "true");
  }
}
