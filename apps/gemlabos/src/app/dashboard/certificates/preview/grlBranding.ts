import type { Laboratory } from "../../../../lib/types";

/**
 * GRL's own fixed brand assets and fixed lab signatory, used to match
 * their real paper "Sapphire Report" / "Advanced Report" / "Terms &
 * Limitation" certificate designs as closely as possible (real reference
 * photos supplied by the laboratory owner — docs/certificate-engine.md).
 *
 * These are scoped to GRL specifically (`isGrlLaboratory`), never applied
 * unconditionally to every tenant: this is a multi-tenant platform, and a
 * named individual's real signature/credentials belongs only on the
 * certificates of the laboratory that actually employs them. Any other
 * laboratory tenant using GEMSTONE_IDENTIFICATION falls back to the
 * generic `laboratory.logoUrl`/`authorizedBy`-only rendering the preview
 * already had before this redesign.
 */
const GRL_SLUG = "gem-research-lab-ceylon";

export function isGrlLaboratory(laboratory: Laboratory | null): boolean {
  return laboratory?.slug === GRL_SLUG;
}

export const GRL_ASSETS = {
  logoGold: "/certificates/grl/grl-logo-gold.png",
  /** Reversed/white lockup for a red panel — paper Terms & Limitation page
   * and the PVC card's red back. */
  logoOnRed: "/certificates/grl/logo-lockup-orange.png",
  /** Light/cream lockup for the PVC card's black front. */
  logoLight: "/certificates/grl/logo-lockup-light.png",
  /** Re-cropped accreditation badge row — the earlier crop clipped the
   * "GEMMOLOGISTS ASSOCIATION OF SRI LANKA" line, so every layout
   * (paper and card) uses this one. */
  accreditationBadges: "/certificates/grl/badges.png",
} as const;

/** GRL's one fixed "Consultant Gemologist" lab signatory — appears,
 * unchanged, on every Sapphire Report and Advanced Report GRL issues. Not
 * a per-certificate field; this is who signs off on GRL's reports, same
 * as on their real paper certificates. */
export const GRL_LAB_SIGNATORY = {
  title: "( Gemmologist )",
  name: "M.Z.M. Basith",
  credential: "MGA - SL/ GG-GIA",
  role: "Consultant Gemologist",
};

export const GRL_CONTACT = {
  addressLine: "No 24/2B, Hill Street, Dehiwala, Sri Lanka.",
  mobile: "0094 77 20 60 846",
  tel: "0094 11 22 22 222",
  email: "info@gemresearchlab.lk",
};

/** Condensed terms shown on the PVC Card's back — a short summary, not
 * the full legal text of the paper report's Terms & Limitation page
 * (reference: docs/reference-certificates/card-design/cards.mjs). */
export const CARD_TERMS_CONDENSED = [
  "This report becomes invalid if any changes are made to the stone or the report.",
  "Reports issued are not guaranteed valuations or appraisals and Gem Research Lab makes no representation or warranty regarding the reports issued or the article described in them. Each report contains a description of the article tested based upon tests and techniques used by Gem Research Lab at the time of examination.",
  "Gem Research Lab and its employees shall not be liable for any loss, damage or expense for any error in or omission from any report, or for its issuance or use.",
  'Heat treatment: "N" no indication of heat present. "H" indication of heat present, enhanced by heat without residue. "H (Be)" colour modified by lattice diffusion. "ND" not determinable.',
  "It is possible to enhance or treat a gemstone during its life; comments on treatment are specific to the time of examination.",
  "This card is a summary. The full Terms & Limitation of the Gem Research Lab report apply.",
];
