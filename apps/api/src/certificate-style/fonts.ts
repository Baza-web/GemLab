import { FONT_WIDTHS } from "./font-metrics.generated";

/** The typefaces a style may use. All are vendored under the SIL Open Font
 * License in apps/gemlabos/public/certificate-fonts. */
export const FONTS = {
  arimo: { label: "Arimo (like Arial / Helvetica)", italic: true },
  tinos: { label: "Tinos (like Times New Roman)", italic: true },
  "eb-garamond": { label: "EB Garamond (classic book)", italic: true },
  "playfair-display": { label: "Playfair Display (elegant headings)", italic: true },
  montserrat: { label: "Montserrat (modern)", italic: true },
  lato: { label: "Lato (clean, friendly)", italic: true },
  cinzel: { label: "Cinzel (Roman capitals)", italic: false },
  "courier-prime": { label: "Courier Prime (typewriter)", italic: true },
} as const;

export type FontKey = keyof typeof FONTS;

export function isFontKey(value: unknown): value is FontKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(FONTS, value);
}

const faces = new Map<string, Map<string, number>>();

function face(font: FontKey, bold: boolean, italic: boolean): Map<string, number> {
  const key = `${font}-${bold ? 700 : 400}-${italic ? "italic" : "normal"}`;
  let widths = faces.get(key);
  if (!widths) {
    widths = new Map();
    for (const [width, characters] of FONT_WIDTHS[key] ?? []) {
      for (const character of characters) widths.set(character, width);
    }
    faces.set(key, widths);
  }
  return widths;
}

/** The browser borrows a letter missing from the typeface from Arimo (the
 * second name in the style page's font list), so its width counts here. */
function characterWidth(character: string, font: FontKey, bold: boolean, italic: boolean): number | null {
  return face(font, bold, italic).get(character) ?? face("arimo", bold, italic).get(character) ?? null;
}

/** Width of one line in mm at `sizePt`, without kerning (the page turns
 * kerning and ligatures off, so this is what prints). */
export function textWidthMm(text: string, look: { font: FontKey; bold: boolean; italic: boolean }, sizePt: number): number {
  let units = 0;
  for (const character of text) units += characterWidth(character, look.font, look.bold, look.italic) ?? 1000;
  return (units / 1000) * sizePt * MM_PER_PT;
}

export const MM_PER_PT = 25.4 / 72;

/** Characters neither the typeface nor its stand-in can print. */
export function unprintable(text: string, look: { font: FontKey; bold: boolean; italic: boolean }): string[] {
  const missing = new Set<string>();
  for (const character of text) {
    if (character !== "\n" && characterWidth(character, look.font, look.bold, look.italic) === null) missing.add(character);
  }
  return [...missing];
}
