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
  logoOnRed: "/certificates/grl/grl-logo-on-red.png",
  accreditationBadges: "/certificates/grl/accreditation-badges.png",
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
