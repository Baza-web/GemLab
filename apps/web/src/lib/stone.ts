import type { VerificationResult } from "./verify-api";

/**
 * Reads the stone's recorded shape, colour and size, which laboratories type
 * as free text, into what the certificate check can draw. Anything it does
 * not recognise stays null and is drawn plain: the page must never suggest a
 * shape or colour the laboratory did not record.
 */
export type StoneShape = "round" | "oval" | "cushion" | "square" | "step" | "pear" | "marquise" | "cabochon" | "pearl";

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
  colour: StoneColour | null;
  /** Width divided by length, from the recorded size. */
  ratio: number | null;
}

const SHAPES: Array<[RegExp, StoneShape]> = [
  [/cabochon|\bcab\b|sugar ?loaf/, "cabochon"],
  [/pear|tear ?drop|\bdrop\b/, "pear"],
  [/marquise|navette/, "marquise"],
  [/cushion/, "cushion"],
  [/emerald|octagon|asscher|baguette|\bstep\b|radiant|rectang/, "step"],
  [/princess|square/, "square"],
  [/oval/, "oval"],
  [/round|brilliant/, "round"],
];

const colour = (hue: number, saturation: number, light: number, deep: string): StoneColour => ({ hue, saturation, light, deep });
const COLOURS: Array<[words: string, colour: StoneColour]> = [
  ["colou?rless|white|clear", colour(215, 26, 74, "#2c3a52")],
  ["padparadscha|peach|salmon", colour(14, 78, 62, "#7a2a18")],
  ["cornflower", colour(222, 66, 56, "#1c2f78")],
  ["teal|cyan|turquoise", colour(186, 60, 42, "#0b3f49")],
  ["blue|indigo", colour(229, 62, 42, "#101a5c")],
  ["green|mint|olive", colour(152, 56, 40, "#073d2e")],
  ["pink|rose|magenta", colour(334, 68, 52, "#6b0f3a")],
  ["purple|violet|lavender|lilac|mauve", colour(276, 50, 50, "#3b1763")],
  ["red|crimson|scarlet|pigeon", colour(352, 72, 42, "#5c0a18")],
  ["orange", colour(24, 84, 52, "#74300a")],
  ["yellow|golden?|canary|honey", colour(45, 82, 54, "#5c4300")],
  ["brown|cognac|champagne", colour(26, 44, 40, "#43260f")],
  ["grey|gray|silver", colour(220, 8, 54, "#333a45")],
  ["black", colour(260, 8, 22, "#17141c")],
];

function readShape(text: string): StoneShape | null {
  return SHAPES.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** The first whole colour word decides ("greenish blue" is blue, "blue with
 * slight green zoning" too); failing that, the first "-ish" one. */
function readColour(text: string): StoneColour | null {
  for (const ending of ["(?![a-z])", "ish"]) {
    let best: { at: number; colour: StoneColour } | null = null;
    for (const [words, found] of COLOURS) {
      const at = text.search(new RegExp(`(?<![a-z])(?:${words})${ending}`));
      if (at >= 0 && (!best || at < best.at)) best = { at, colour: found };
    }
    if (best) return best.colour;
  }
  return null;
}

/** "7.92 x 6.85 x 4.31" is length, width, depth. */
function readRatio(text: string): number | null {
  const [a, b] = (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  if (!a || !b) return null;
  const ratio = Math.min(a, b) / Math.max(a, b);
  return ratio >= 0.3 ? ratio : null;
}

export function readStone(result: VerificationResult): Stone {
  const all = recorded(result);
  const text = (key: string) => (typeof all[key] === "string" ? (all[key] as string).toLowerCase() : "");
  const size = text("dimensionsMm") || text("measurementsMm") || text("sizeMm");

  if (result.type === "PEARL_IDENTIFICATION") {
    return { shape: "pearl", colour: colour(32, 24, 82, "#4a3f3a"), ratio: null };
  }
  if (result.subject?.kind === "jewellery") return { shape: null, colour: null, ratio: null };

  const isDiamond = result.type === "DIAMOND_GRADING";
  return {
    shape: readShape(`${text("shape")} ${text("cut")}`.trim()),
    colour:
      readColour(text("color")) ??
      (isDiamond ? (readColour(text("colorGrade")) ?? (/^[d-z](\W|$)/.test(text("colorGrade")) ? COLOURS[0][1] : null)) : null),
    ratio: readRatio(size),
  };
}

/** Everything recorded, once each. Where the certificate and the stone's own
 * record both have a value, the certificate's counts. */
export function recorded(result: VerificationResult): Record<string, unknown> {
  const subject = dropEmpty(result.subject);
  const data = dropEmpty(result.data);
  // The same thing under another name on a diamond report.
  if (data.caratWeight !== undefined) delete subject.weightCarats;
  return { ...subject, ...data };
}

function dropEmpty(entries: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entries ?? {}).filter(([, value]) => value !== null && value !== undefined && value !== ""),
  );
}
