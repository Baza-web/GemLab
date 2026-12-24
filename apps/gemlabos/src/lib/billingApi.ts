/** Client for online sign-up and card payment (docs/billing.md). */
import { ApiError, getToken, setToken } from "./api";
import type { CertificateAllowance } from "./types";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";

export type PlanTier = "STARTER" | "PROFESSIONAL" | "BUSINESS";

export interface SellablePlan {
  tier: PlanTier;
  name: string;
  priceMonthly: number;
  currency: string;
  maxCertificatesPerMonth: number | null;
}
export interface StarterPack {
  certificates: number;
  amountCents: number;
  currency: string;
}
export type SignupOffer =
  | { open: false }
  | { open: true; trialDays: number; starterPack: StarterPack; plans: SellablePlan[] };

export interface Billing {
  /** Card payment is switched on. */
  enabled: boolean;
  testMode: boolean;
  laboratoryCode: string;
  /** The plan was set by hand: nothing to pay or change here. */
  arranged: boolean;
  /** Signed up online and not checked by us yet: nothing can be paid or issued. */
  awaitingApproval: boolean;
  /** What the card is really charged a month. */
  cardPriceMonthly: number | null;
  status: "INCOMPLETE" | "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED";
  plan: { tier: string; name: string } | null;
  trialEndsAt: string | null;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean;
  /** 0 when the laboratory has already had its trial. */
  trialDays: number;
  starterPack: StarterPack & { bought: boolean; left: number };
  plans: SellablePlan[];
  allowance: CertificateAllowance;
}

export interface SignupInput {
  laboratoryName: string;
  country: string;
  timezone?: string;
  fullName: string;
  email: string;
  password: string;
  website: string;
}

async function call<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "We couldn’t reach GemLab OS. Check your connection and try again.");
  }
  if (!res.ok) {
    const answer = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(answer?.message) ? answer.message.join(". ") : answer?.message;
    throw new ApiError(res.status, message ?? "Something went wrong. Please try again.");
  }
  return res.json() as Promise<T>;
}

export const fetchSignupOffer = () => call<SignupOffer>("GET", "/public/signup");

/** Creates the laboratory and signs its owner in. */
export async function signUp(input: SignupInput): Promise<void> {
  const { accessToken } = await call<{ accessToken: string }>("POST", "/public/signup", input);
  setToken(accessToken);
}

export const fetchBilling = () => call<Billing>("GET", "/laboratory/billing");
export const refreshBilling = () => call<Billing>("POST", "/laboratory/billing/refresh");
export const startPlan = (tier: PlanTier) => call<{ url: string }>("POST", "/laboratory/billing/plan", { tier });
export const buyStarterPack = () => call<{ url: string }>("POST", "/laboratory/billing/starter-pack");
/** `freeNow`: the person was told nothing is charged now. The server refuses if
 * that is no longer true. */
export const changePlan = (tier: PlanTier, freeNow: boolean) =>
  call<Billing>("POST", "/laboratory/billing/change-plan", { tier, freeNow });
export const openBillingPortal = () => call<{ url: string }>("POST", "/laboratory/billing/portal");

export function money(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

export function longDate(value: string | Date): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
}
