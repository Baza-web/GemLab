import type { VerificationResult } from "./verify-api";

/**
 * Reads the shape, colour and size on a certificate, which laboratories type
 * as free text, into what the certificate check can draw. Only what the
 * certificate itself says is read, never the notes taken when the stone came
 * in. Anything unclear stays null and is not drawn: the page must never
 * suggest a shape or colour the laboratory did not certify.
 */
export type StoneShape = "round" | "oval" | "cushion" | "square" | "step" | "pear" | "marquise";

export interface StoneColour {
  hue: number;
  saturation: number;
  /** Middle lightness of the facets, in percent. */
  light: number;
  /** The panel behind the stone; white text on it stays easy to read. */
  deep: string;
}

export interface Stone {
  shape: StoneShape | null;
  /** Smooth and domed (a cabochon) instead of faceted. */
  dome: boolean;
  colour: StoneColour | null;
  /** Width divided by length. */
  ratio: number;
}

export const NO_STONE: Stone = { shape: null, dome: false, colour: null, ratio: 1 };

/** Outlines we have no drawing for. Looked for first, so that a "heart
 * brilliant" or "rounded triangle" is not taken for a round stone. */
const NOT_DRAWN =
  /\bhalf\b|round(ed)? ?(square|rect)|heart|tri(ll|angle|angular)|moon|star|hexagon|kite|shield|briolette|rose cut|bead|ball|sphere|carv|engrav|free ?-?form|baroque|lozenge|trap[ei]z|bullet|baguette|radiant|sugar ?-?loaf|irregular|rough|fancy|other|mixed shapes|various/;

const SHAPES: Array<[RegExp, StoneShape, ratio: number]> = [
  [/cushion/, "cushion", 0.88],
  [/pear|tear ?-?drop/, "pear", 0.68],
  [/marquise|navette/, "marquise", 0.5],
  [/asscher|square (emerald|octagon|step)/, "step", 1],
  [/emerald|octagon/, "step", 0.74],
  [/princess|\bsquare\b/, "square", 1],
  [/\boval\b/, "oval", 0.78],
  [/\bround\b/, "round", 1],
];

const COLOURLESS: StoneColour = { hue: 215, saturation: 26, light: 70, deep: "#2c3a52" };
const PALETTE: Array<[words: RegExp, colour: StoneColour]> = [
  [/\b(colou?rless|white)\b/, COLOURLESS],
  [/\bpad(paradscha|maraga)\b/, { hue: 14, saturation: 78, light: 62, deep: "#7a2a18" }],
  [/\bteal\b|\bturquoise\b/, { hue: 186, saturation: 60, light: 42, deep: "#0b3f49" }],
  [/\bblue\b/, { hue: 229, saturation: 62, light: 42, deep: "#101a5c" }],
  [/\b(green|olive)\b/, { hue: 152, saturation: 56, light: 40, deep: "#073d2e" }],
  [/\b(pink|rose|magenta)\b/, { hue: 334, saturation: 68, light: 52, deep: "#6b0f3a" }],
  [/\b(purple|violet|lavender|lilac|mauve)\b/, { hue: 276, saturation: 50, light: 50, deep: "#3b1763" }],
  [/\bred\b|pigeon'?s? blood/, { hue: 352, saturation: 72, light: 42, deep: "#5c0a18" }],
  [/\borange\b/, { hue: 24, saturation: 84, light: 52, deep: "#74300a" }],
  [/\b(yellow|golden|canary)\b/, { hue: 45, saturation: 82, light: 54, deep: "#5c4300" }],
  [/\b(brown|cognac|champagne)\b/, { hue: 26, saturation: 44, light: 40, deep: "#43260f" }],
  [/\b(grey|gray)\b/, { hue: 220, saturation: 8, light: 54, deep: "#333a45" }],
  [/\bblack\b/, { hue: 260, saturation: 8, light: 22, deep: "#17141c" }],
];

/** Exactly one colour word, or nothing: "greenish blue" is blue, while
 * "yellow-green", "bi-colour" and "green to red" are not one colour. A light
 * colour is drawn light and a mere tint not at all: depth of colour is much
 * of a stone's value. */
function readColour(text: string): StoneColour | null {
  if (/\bgold\b|chang|shift|\bbi\b|bi-?colou?r|part[iy]|multi|two|tone|zon|\bto\b|\bnot?\b/.test(text)) return null;
  // Names that already carry the colour word after them.
  const plain = text.replace(/\bpadparadscha\b.*/, "padparadscha").replace(/\b(teal|turquoise) (blue|green)\b/, "$1");
  const found = PALETTE.filter(([words]) => words.test(plain));
  if (found.length !== 1 || /faint|very light|very pale|tint|slight|trace/.test(text)) return null;
  const [, colour] = found[0];
  if (colour === COLOURLESS || !/\b(light|pale|pastel|soft|baby|sky)\b/.test(text)) return colour;
  return { ...colour, saturation: Math.round(colour.saturation * 0.7), light: Math.min(78, colour.light + 26) };
}

function readDiamondGrade(text: string): StoneColour | null {
  // D to J look colourless. Below that is a tint, up to the "fancy" colours.
  if (/^[d-j](\s*[-/+]\s*[d-j])?[+-]?$/.test(text)) return COLOURLESS;
  return text.startsWith("fancy") ? readColour(text) : null;
}

/** "7.92 x 6.85 x 4.31" is length, width, depth. "7.92 - 7.95 x 4.80" is a
 * round stone's two diameters and depth, which says nothing about width. */
function readRatio(text: string): number | null {
  const parts = text
    .replace(/(\d),(\d)/g, "$1.$2")
    .split(/[x×*]/)
    .map((part) => part.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? []);
  if (parts.length < 2 || parts[0].length !== 1 || parts[1].length !== 1) return null;
  const [[a], [b]] = parts;
  const ratio = Math.min(a, b) / Math.max(a, b);
  return ratio >= 0.3 ? ratio : null;
}

export function readStone(result: VerificationResult): Stone {
  const text = (key: string) => {
    const value = result.data?.[key];
    return typeof value === "string" ? value.trim().toLowerCase() : "";
  };
  if (result.type !== "GEMSTONE_IDENTIFICATION" && result.type !== "DIAMOND_GRADING") return NO_STONE;

  // "Cut" often holds a style ("brilliant", "step"), so it names the outline
  // only when no shape was given.
  const outline = text("shape") || text("cut");
  const known = NOT_DRAWN.test(outline) ? undefined : SHAPES.find(([pattern]) => pattern.test(outline));
  const dome = /cabochon|\bcab\b/.test(`${text("shape")} ${text("cut")}`);
  if (!known || (dome && known[1] !== "round" && known[1] !== "oval")) return NO_STONE;

  const [, shape, usual] = known;
  const isFixed = shape === "round" || shape === "square";
  return {
    shape,
    dome,
    colour: result.type === "DIAMOND_GRADING" ? readDiamondGrade(text("colorGrade")) : readColour(text("color")),
    ratio: isFixed ? 1 : (readRatio(text("dimensionsMm") || text("measurementsMm")) ?? usual),
  };
}
