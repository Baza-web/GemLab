/** Shared field-value formatting for GEMSTONE_IDENTIFICATION's dotted-row
 * (Sapphire Report) and grid-cell (PVC Card) layouts — one source so the
 * two never drift on fallback wording or which field backs "Comments". */
export function getGemstoneValue(data: Record<string, unknown>, key: string, fallback = "—"): string {
  const v = data[key];
  return v === undefined || v === null || v === "" ? fallback : String(v);
}

export function getGemstoneWeight(data: Record<string, unknown>, fallback = "—"): string {
  const v = data.weightCarats;
  return v === undefined || v === null || v === "" ? fallback : `${v} ct`;
}

/** "Comments" falls back to the treatment disclosure field when no
 * separate comment was entered — same on the paper report and the card. */
export function getGemstoneComments(data: Record<string, unknown>, fallback = "—"): string {
  const comments = getGemstoneValue(data, "comments", "");
  if (comments) return comments;
  return getGemstoneValue(data, "treatmentDisclosure", fallback);
}
