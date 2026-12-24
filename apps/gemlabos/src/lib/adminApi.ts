/** Client for the platform owner's own page (/admin). Its sign-in is kept
 * apart from a laboratory's, and only for this browser tab. */
import { ApiError } from "./api";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";
const TOKEN_KEY = "gemlabos.platformToken";

export interface AdminLaboratory {
  id: string;
  name: string;
  slug: string;
  country: string;
  state: "WAITING" | "OPEN" | "ON_HOLD";
  signedUpOnline: boolean;
  /** Signed up and never approved, also after "Don't approve". */
  neverApproved: boolean;
  createdAt: string;
  owner: { fullName: string; email: string } | null;
  plan: string | null;
  cardIsCharged: boolean;
  certificatesIssued: number;
}

export function isAdminSignedIn(): boolean {
  try {
    return !!sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return false;
  }
}

export function signOutAdmin(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Nothing was kept.
  }
}

async function call<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    const token = sessionStorage.getItem(TOKEN_KEY);
    res = await fetch(`${API_BASE_URL}/platform${path}`, {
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

export async function signInAdmin(email: string, password: string): Promise<void> {
  signOutAdmin();
  const { accessToken } = await call<{ accessToken: string }>("POST", "/auth/login", { email, password });
  sessionStorage.setItem(TOKEN_KEY, accessToken);
}

export const fetchAdminLaboratories = () => call<AdminLaboratory[]>("GET", "/approvals");
export const approveLaboratory = (id: string) => call<{ emailed: boolean }>("POST", `/approvals/${id}/approve`);
export const holdLaboratory = (id: string) => call<{ emailed: boolean }>("POST", `/approvals/${id}/hold`);
