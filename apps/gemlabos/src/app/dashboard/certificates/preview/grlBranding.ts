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
  /** Flat gold lockup on white — the Sapphire Report and Advanced Report's
   * header logo, measured off GRL's real documents. */
  logoLockup: "/certificates/grl/logo-lockup.png",
  /** Reversed/white lockup for a red panel — the PVC card's red back. */
  logoOnRed: "/certificates/grl/logo-lockup-orange.png",
  /** Light/cream lockup for the PVC card's black front. */
  logoLight: "/certificates/grl/logo-lockup-light.png",
  /** Re-cropped accreditation badge row — the earlier crop clipped the
   * "GEMMOLOGISTS ASSOCIATION OF SRI LANKA" line, so every layout
   * (paper and card) uses this one. */
  accreditationBadges: "/certificates/grl/badges.png",
  /** The real tri-fold Terms & Limitation cover artwork (198.2 x 210mm,
   * logo + "GEMSTONE REPORT" already baked in) — used as an image, not
   * recreated in CSS. */
  termsCover: "/certificates/grl/terms-cover-red.jpg",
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

/** GRL's own "Terms & Limitation" text, transcribed from the lab's
 * real document (docs/reference-certificates/report-design/reports.mjs).
 * Verbatim apart from one correction the Owner asked for: another
 * lab's name in the original Caution paragraph is replaced with GRL's
 * own name. A "\n" marks a real line break within one paragraph. */
export const GRL_TERMS: string[] = [
  "This report becomes invalid if any changes are made to the stone or the report",
  "The Client agrees to be responsible, and to hold Gem Research Lab & its employees harmless from any and all injury, loss, damage or destruction of articles entrusted for examination while in the possession of Gem Research Lab resulting from any cause whatsoever  not caused by the proven negligence of Gem Research Lab or its employees.",
  "Gem Research Lab and its employees shall not be liable for any loss, damage or expense for any error in or omission from any report or for its issuance or use even if caused by or resulting from the proven negligence or their fault ( except proven fraud, willful misconduct or gross negligence) of Gem Research Lab or any of its employees.",
  "Gem Research Lab and its employees shall not be liable for special or consequential damages for any error in or omission from any report or for its issuance or use even if advised of the possibility of such damages.",
  "Reports issued are not guaranteed valuations or appraisals and Gem Research Lab makes no representation or warranty regarding the reports issued or the article described in them. Each report contains a description of the article tested based upon tests and techniques used by Gem Research Lab at the time of examination.",
  "The Laboratory has rights to refuse the issuance of a gem report or whatsoever at anytime.",
  "Heat Treatment Opinion (Mainly Corundum only)",
  "Most of the corundums (Rubies and Sapphires) in the market are subjected to some form of heat treatment to enhance their color or clarity as the resulting colours are stable under normal condition of display, wear and storage. These treatments become so well established that they are considered legitimate trade practice.",
  "As different types of heat treatment occur as high and low temperature heat treatment, it is always a challenge and time consuming task to give an opinion as stone not treated. Persons submitting a corundum may request for an opinion for treatment. If so requested, any possible information may be given under  “COMMENTS”.",
  "“No indication of heat present” or symbol “N” is depicted. No Gemmological properties indicate that heat enhancement process was applied.",
  "“Indication of heat present” or symbol “H” enhanced by heat without residue.",
  "“Indication of heating, color modified / altered by (lattice) diffusion chemical elements from an external source or symbol ”H (Be)”\n“Be” treated stones which shows highly indicative inclusions and / color rim along the girdle.",
  "To carry out test treatment with light elements further advanced analysis necessary with LIBS (Laser induced breakdown spectroscopy) or more precisely with LAICPMS (Laser Ablation Inductively Coupled Plasma Mass Spectrometry).",
  "When evidence are not conclusive enough to determine whether this gemstone has been heat treated or not or symbol “ND” is indicated. This means the particular gemstone not heat treated or treatment not detectable. No decision is given on treatment on this stance.",
  "Any corundum that shows indication of heat treatment and degree of heating along fractures which also contains residue from heating process shall be described “indication of heat plus minor. Minor to moderate, moderate to significant or significant residue is fissures” according to how they present.",
  "If any corundum fissures, fractures or cavities filled with foreign substance (such as lead glass) by heat treatment to enhance clarity shall be described under “COMMENTS” indication of heat plus clarity enhancement present.",
  "Heavyglass filling rubies or sapphires are noted as “RUBY GLASS COMPOSITE” in the identification.\nCaution : it is possible to enhance or treat a corundum during its life. Therefore, comments regarding treatment and / enhancement given in this report are specific only to the time period that the gemstone is actually within Gem Research Lab. Rechecks may be necessary if the period of duration has already lapsed or ownership of the gemstone has changed.",
  "Other Gems:\nSome gems that are subjected to low temperature heat and / irradiation whose treatments are not detectable are Amethyst, Citrine, Smoky Quartz, Aquamarine, Morganite, Topaz, Tanzanite, Zircon, Tourmaline, Spinel etc...",
  "Origin opinion (Mainly corundum)",
  "Upon customer request, when possible, a professional opinion of the locality can be given mainly based on internal characteristics of the gemstone.",
];

/** The one gemmologist who signs every GRL Sapphire/Advanced Report (same
 * person as GRL_LAB_SIGNATORY above, as the 3 lines the real document
 * prints them as). */
export const GRL_GEMMOLOGIST_LINES: string[] = ["M.Z.M. Basith", "MGA - SL/ GG-GIA", "Consultant Gemologist"];

/** Single-line form of GRL's address, used on the Sapphire Report footer
 * exactly as on the real document. */
export const GRL_ADDRESS_LINE =
  "No 24/2B, Hill Street, Dehiwala, Sri Lanka. | Mob : 0094 77 20 60 846 | Tel :  0094 11 22 22 222 | Email : info@gemresearchlab.lk";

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
