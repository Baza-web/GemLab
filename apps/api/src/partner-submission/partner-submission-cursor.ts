import { BadRequestException } from "@nestjs/common";

export interface SubmissionCursor {
  updatedAt: Date;
  id: string;
}

/**
 * Opaque keyset cursor for `GET /api/v1/partner/submissions`: the
 * (`updatedAt`, `id`) of the last row of the previous page. The list is
 * ordered by exactly that pair, so rows that share one `updatedAt`
 * millisecond are still paged through one by one — never skipped, never
 * repeated — which an offset or a timestamp-only cursor could not promise.
 */
export function encodeSubmissionCursor(cursor: SubmissionCursor): string {
  return Buffer.from(`${cursor.updatedAt.toISOString()}|${cursor.id}`, "utf8").toString("base64url");
}

export function decodeSubmissionCursor(raw: string): SubmissionCursor {
  const decoded = Buffer.from(raw, "base64url").toString("utf8");
  const separator = decoded.indexOf("|");
  const updatedAt = new Date(separator > 0 ? decoded.slice(0, separator) : "");
  const id = separator > 0 ? decoded.slice(separator + 1) : "";

  if (Number.isNaN(updatedAt.getTime()) || id.length === 0 || id.length > 64) {
    throw new BadRequestException("Invalid cursor");
  }
  return { updatedAt, id };
}
