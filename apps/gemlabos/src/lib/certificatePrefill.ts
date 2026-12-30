import type { CertificateFieldSpec, Gemstone, JewelleryItem } from "./types";

/** What the laboratory already recorded about the chosen stone or piece, under
 * the names the certificate forms use (they differ per kind of certificate). */
function recorded(subject: Gemstone | JewelleryItem | undefined): Record<string, string | null | undefined> {
  if (!subject) return {};
  if ("gemstoneNumber" in subject) {
    return {
      species: subject.species,
      variety: subject.variety,
      color: subject.color,
      shape: subject.shape,
      weightCarats: subject.weightCarats,
      caratWeight: subject.weightCarats,
      dimensionsMm: subject.dimensionsMm,
      measurementsMm: subject.dimensionsMm,
      sizeMm: subject.dimensionsMm,
    };
  }
  return { metalType: subject.metalType, grossWeightGrams: subject.grossWeightGrams };
}

/**
 * Fills the form from the record of the chosen stone, so nobody types it
 * twice. Text typed before a stone was chosen stays. Changing to another
 * stone always takes that stone's own record, also over text the user
 * changed: a colour or weight must never move from one stone to another.
 * Fields the record doesn't have (origin, comments, ...) are left alone.
 */
export function prefillCertificate(
  fields: Record<string, string>,
  specs: CertificateFieldSpec[],
  before: Gemstone | JewelleryItem | undefined,
  now: Gemstone | JewelleryItem | undefined,
): Record<string, string> {
  const old = recorded(before);
  const fresh = recorded(now);
  const next = { ...fields };
  for (const { key } of specs) {
    if (key in old || (key in fresh && !next[key])) next[key] = String(fresh[key] ?? "");
  }
  return next;
}
