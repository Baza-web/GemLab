import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { BillingConfig } from "./billing.config";

const TIMEOUT_MS = 20_000;
/** Pinned, so a change of the account's default never changes what we read. */
const API_VERSION = "2024-06-20";

export type StripeParams = { [key: string]: string | number | boolean | undefined | StripeParams | StripeParams[] };

export interface StripeList<T> {
  data: T[];
}
export interface StripeSubscription {
  id: string;
  status: string;
  created: number;
  trial_end: number | null;
  current_period_end: number;
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  items: StripeList<{ id: string; price: { product: string; unit_amount: number | null } }>;
}
export interface StripeSession {
  id: string;
  url: string | null;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid" | "no_payment_required";
}

/** Stripe's own error code, for the few the callers handle. */
export class StripeError extends ServiceUnavailableException {
  constructor(
    readonly stripeStatus: number,
    readonly stripeCode: string | undefined,
  ) {
    super(
      stripeStatus
        ? "The payment service could not do that just now. Please try again in a moment."
        : "The payment service did not answer. Reload this page and check your plan before trying again.",
    );
  }
}

/** Stripe takes nested values as a[b][c]=value. */
export function encodeForm(params: StripeParams, prefix = ""): string[] {
  return Object.entries(params).flatMap(([key, value]) => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === undefined) return [];
    if (Array.isArray(value)) return value.flatMap((item, i) => encodeForm(item, `${name}[${i}]`));
    if (typeof value === "object") return encodeForm(value, name);
    return [`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`];
  });
}

/** The few Stripe calls GemLog OS makes. Card details never reach this
 * server: people type them on Stripe's own page. */
@Injectable()
export class StripeClient {
  private readonly logger = new Logger(StripeClient.name);

  constructor(private readonly config: BillingConfig) {}

  get<T>(path: string, params: StripeParams = {}): Promise<T> {
    const query = encodeForm(params).join("&");
    return this.call<T>("GET", query ? `${path}?${query}` : path);
  }

  post<T>(path: string, params: StripeParams = {}): Promise<T> {
    return this.call<T>("POST", path, encodeForm(params).join("&"));
  }

  delete<T>(path: string): Promise<T> {
    return this.call<T>("DELETE", path);
  }

  private async call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: string): Promise<T> {
    let response: Response;
    let answer: { error?: { code?: string; type?: string } };
    try {
      response = await fetch(`${this.config.apiBase}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${this.config.secretKey}`,
          "Stripe-Version": API_VERSION,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      answer = (await response.json()) as typeof answer;
    } catch {
      this.logger.warn("Stripe could not be reached");
      throw new StripeError(0, undefined);
    }
    if (!response.ok) {
      // Codes only: Stripe's message can repeat part of the key.
      const { code, type } = answer.error ?? {};
      this.logger.warn(`Stripe answered ${response.status} (${type ?? "no type"}, ${code ?? "no code"})`);
      throw new StripeError(response.status, code);
    }
    return answer as T;
  }
}
