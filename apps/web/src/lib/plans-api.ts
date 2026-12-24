const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";

/** fetchPlans runs on this server, which may not be able to reach the API's
 * public address. Same setting as the certificate check (verify-api). */
const SERVER_API_BASE_URL = process.env.API_INTERNAL_BASE_URL ?? API_BASE_URL;

export interface PublicPlan {
  tier: "STARTER" | "PROFESSIONAL" | "BUSINESS" | "ENTERPRISE";
  name: string;
  /** null = no published price. */
  priceMonthly: number | null;
  currency: string;
  /** null = no fixed number. Same for the two below. */
  maxCertificatesPerMonth: number | null;
  maxUsers: number | null;
  maxBranches: number | null;
}

/** The plans as the platform admin has set them. null when they can't be
 * read, so the page can say so instead of showing old or invented prices. */
export async function fetchPlans(): Promise<PublicPlan[] | null> {
  try {
    const res = await fetch(`${SERVER_API_BASE_URL}/public/plans`, { cache: "no-store" });
    return res.ok ? ((await res.json()) as PublicPlan[]) : null;
  } catch {
    return null;
  }
}

export interface SignupOffer {
  /** Where online sign-up is, on the staff app. */
  url: string;
  trialDays: number;
  starterPack: { certificates: number; amountCents: number; currency: string };
}

/** null unless online sign-up is really open (docs/billing.md), so the page
 * never offers a trial that does not exist. */
export async function fetchSignupOffer(): Promise<SignupOffer | null> {
  const app = process.env.GEMLABOS_BASE_URL?.replace(/\/+$/, "");
  if (!app) return null;
  try {
    const res = await fetch(`${SERVER_API_BASE_URL}/public/signup`, { cache: "no-store" });
    const offer = res.ok ? ((await res.json()) as { open: boolean } & Omit<SignupOffer, "url">) : null;
    return offer?.open ? { url: `${app}/signup`, trialDays: offer.trialDays, starterPack: offer.starterPack } : null;
  } catch {
    return null;
  }
}

export interface DemoRequestInput {
  laboratoryName: string;
  contactName: string;
  email: string;
  phone: string;
  country: string;
  monthlyVolume: string;
  message: string;
  website: string;
}

/** Throws an Error whose message can be shown to the visitor. */
export async function sendDemoRequest(input: DemoRequestInput): Promise<void> {
  const failed = "We couldn’t send your request. Check your connection and try again. Nothing you typed is lost.";
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}/public/demo-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error(failed);
  }
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
  const message = Array.isArray(body?.message) ? body.message.join(". ") : body?.message;
  throw new Error((res.status === 400 || res.status === 429) && message ? message : failed);
}
