import { createHmac, timingSafeEqual } from "crypto";

const TOLERANCE_S = 5 * 60;

/** Checks a `Stripe-Signature` header (t=…,v1=…) over the exact body bytes. */
export function isStripeSignatureValid(
  body: Buffer,
  header: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((part) => part.trim().split("=", 2));
  const time = parts.find(([key]) => key === "t")?.[1];
  if (!time || !/^\d+$/.test(time) || Math.abs(nowSeconds - Number(time)) > TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${time}.`).update(body).digest();
  return parts.some(([key, value]) => {
    if (key !== "v1" || !/^[0-9a-f]{64}$/.test(value ?? "")) return false;
    return timingSafeEqual(Buffer.from(value, "hex"), expected);
  });
}
