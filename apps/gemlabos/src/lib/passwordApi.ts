/** Client for "forgot password" (the pages before sign-in). */
import { ApiError } from "./api";

const API_BASE_URL = process.env.NEXT_PUBLIC_GEMLABOS_API_BASE_URL ?? "http://localhost:4000/api/v1";

async function post<T>(path: string, body: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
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

export const askForPasswordLink = (email: string) => post<{ asked: true }>("/auth/forgot-password", { email });
export const setNewPassword = (token: string, password: string) =>
  post<{ laboratoryCode: string }>("/auth/reset-password", { token, password });
