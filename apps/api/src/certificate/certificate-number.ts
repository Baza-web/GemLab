import { BadRequestException } from "@nestjs/common";

/**
 * A staff-supplied certificate number. The number is printed on the
 * certificate, typed by hand into the public verification page and used
 * verbatim as a path segment (`/verify/{certificateNumber}`,
 * docs/qr-verification.md), so it is restricted to characters that are
 * unambiguous in all three places: upper-case letters, digits and
 * hyphens, 3-32 characters, never starting with a hyphen. No slashes,
 * spaces, dots or percent signs — nothing that needs URL-encoding.
 */
export const MANUAL_CERTIFICATE_NUMBER_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

export const MANUAL_CERTIFICATE_NUMBER_RULE =
  "Certificate number must be 3 to 32 characters long, start with a letter or digit, and use only letters, digits and hyphens (no spaces or slashes).";

/**
 * Returns `null` when no manual number was supplied (absent or blank ->
 * auto-generate), the normalised number when one was, and throws a 400
 * with a human-readable sentence when it was supplied but is not usable.
 */
export function normalizeManualCertificateNumber(raw: string | undefined | null): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized === "") {
    return null;
  }
  if (!MANUAL_CERTIFICATE_NUMBER_PATTERN.test(normalized)) {
    throw new BadRequestException(MANUAL_CERTIFICATE_NUMBER_RULE);
  }
  return normalized;
}
