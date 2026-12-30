import { CertificateType } from "@prisma/client";
import { StyleDesign, TextElement, TextLook, FieldElement } from "./design";
import { FontKey, MM_PER_PT, textWidthMm, unprintable } from "./fonts";
import { findStyleField } from "./style-fields";
import { fieldText, StyleSource } from "./style-values";

/**
 * Works out exactly how a certificate looks in a style: which words, on which
 * lines, at what size. This is the only place that decides it; the builder,
 * the laboratory's preview, the print and the archived PDF all draw this same
 * result, so they cannot differ, and a text that does not fit is known before
 * the certificate is issued.
 */
export interface LaidOutStyle {
  widthMm: number;
  heightMm: number;
  pages: Array<{ background: string | null; items: LaidOutItem[] }>;
  problems: StyleProblem[];
}

interface LaidOutBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export type LaidOutItem =
  | (LaidOutBox & {
      type: "text";
      lines: string[];
      font: FontKey;
      bold: boolean;
      italic: boolean;
      color: string;
      align: "left" | "center" | "right";
      sizePt: number;
      lineHeightMm: number;
      /** Distance from the box's top to the first line. */
      topMm: number;
      /** Printed smaller than designed, because the text is long. */
      shrunk: boolean;
      tooLong: boolean;
    })
  | (LaidOutBox & { type: "picture"; image: string | null; fit: "contain" | "cover"; round: boolean; what: "photo" | "image" | "signature" })
  | (LaidOutBox & { type: "qr" });

export interface StyleProblem {
  code: "TOO_LONG" | "UNPRINTABLE";
  elementId: string;
  page: number;
  /** The field the text comes from, e.g. "data.comments"; null for fixed text. */
  field: string | null;
  label: string;
  message: string;
}

/** Room kept free in every line, for rounding in the browser. */
const SAFETY = 1.015;
const STEP_PT = 0.25;

interface Fitted {
  lines: string[];
  sizePt: number;
  fits: boolean;
}

function wrap(text: string, look: TextLook, sizePt: number, widthMm: number, breakWords: boolean): string[] | null {
  const width = (value: string) => textWidthMm(value, look, sizePt) * SAFETY;
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/[ \t]+/)) {
      const longer = line ? `${line} ${word}` : word;
      if (width(longer) <= widthMm) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      if (width(word) > widthMm) {
        if (!breakWords) return null;
        line = "";
        for (const character of word) {
          if (line && width(line + character) > widthMm) {
            lines.push(line);
            line = "";
          }
          line += character;
        }
      }
    }
    lines.push(line);
  }
  return lines;
}

export function fitText(text: string, look: TextLook, box: { w: number; h: number }): Fitted {
  const lineMm = (sizePt: number) => sizePt * MM_PER_PT * look.lineHeight;
  const oneLine = text.replace(/\s+/g, " ").trim();
  for (let sizePt = look.sizePt; ; sizePt = Math.max(look.minSizePt, sizePt - STEP_PT)) {
    const last = sizePt <= look.minSizePt;
    const lines =
      look.fit === "WRAP"
        ? wrap(text, look, sizePt, box.w, last)
        : textWidthMm(oneLine, look, sizePt) * SAFETY <= box.w
          ? [oneLine]
          : null;
    const fits = lines !== null && lines.length * lineMm(sizePt) <= box.h + 0.01;
    if (fits) return { lines, sizePt, fits };
    if (last) return { lines: lines ?? [oneLine], sizePt, fits: false };
  }
}

function layoutText(
  element: FieldElement | TextElement,
  raw: string,
  page: number,
  type: CertificateType,
  problems: StyleProblem[],
): LaidOutItem {
  const text = element.uppercase ? raw.toLocaleUpperCase("en") : raw;
  const { lines, sizePt, fits } = text.trim() ? fitText(text, element, element) : { lines: [], sizePt: element.sizePt, fits: true };
  const field = element.type === "field" ? element.field : null;
  const label = field ? (findStyleField(type, field)?.label ?? field) : `"${raw.slice(0, 30)}"`;
  const missing = unprintable(text, element);
  if (missing.length > 0) {
    problems.push({
      code: "UNPRINTABLE",
      elementId: element.id,
      page,
      field,
      label,
      message: `${label}: this design's lettering cannot print ${missing.slice(0, 5).join(" ")}. Write it another way.`,
    });
  }
  if (!fits) {
    problems.push({
      code: "TOO_LONG",
      elementId: element.id,
      page,
      field,
      label,
      message: `${label} is too long for its place on the certificate, even in the smallest lettering. Shorten it.`,
    });
  }
  const lineHeightMm = sizePt * MM_PER_PT * element.lineHeight;
  const free = element.h - lines.length * lineHeightMm;
  const topMm = element.valign === "top" ? 0 : element.valign === "bottom" ? free : free / 2;
  return {
    type: "text",
    id: element.id,
    x: element.x,
    y: element.y,
    w: element.w,
    h: element.h,
    lines,
    font: element.font,
    bold: element.bold,
    italic: element.italic,
    color: element.color,
    align: element.align,
    sizePt,
    lineHeightMm: round(lineHeightMm),
    topMm: round(Math.max(0, topMm)),
    shrunk: sizePt < element.sizePt,
    tooLong: !fits,
  };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Names used for the pictures a layout needs; `pictureUrls` gives each an address. */
export const pictureKey = {
  file: (fileId: string) => `file:${fileId}`,
  photo: (documentId: string) => `photo:${documentId}`,
  signature: (documentId: string) => `signature:${documentId}`,
};

export function layoutStyle(design: StyleDesign, type: CertificateType, source: StyleSource): LaidOutStyle {
  const problems: StyleProblem[] = [];
  const pages = design.pages.map((page, index) => ({
    background: page.backgroundFileId ? pictureKey.file(page.backgroundFileId) : null,
    items: page.elements.map((element): LaidOutItem => {
      const { id, x, y, w, h } = element;
      const picture = { type: "picture" as const, id, x, y, w, h, round: false, fit: "contain" as const };
      switch (element.type) {
        case "field":
          return layoutText(element, fieldText(element, type, source), index + 1, type, problems);
        case "text":
          return layoutText(element, element.text, index + 1, type, problems);
        case "photo": {
          const documentId = source.photoDocumentIds[element.index];
          return {
            ...picture,
            what: "photo",
            image: documentId ? pictureKey.photo(documentId) : null,
            fit: element.fit,
            round: element.shape === "round",
          };
        }
        case "image":
          return { ...picture, what: "image", image: pictureKey.file(element.fileId) };
        case "signature":
          return {
            ...picture,
            what: "signature",
            image: source.signatureDocumentId ? pictureKey.signature(source.signatureDocumentId) : null,
          };
        case "qr":
          return { type: "qr", id, x, y, w, h };
      }
    }),
  }));
  return { widthMm: design.widthMm, heightMm: design.heightMm, pages, problems };
}

/** The picture keys a layout draws, each once. */
export function picturesOf(layout: LaidOutStyle): string[] {
  const keys = new Set<string>();
  for (const page of layout.pages) {
    if (page.background) keys.add(page.background);
    for (const item of page.items) if (item.type === "picture" && item.image) keys.add(item.image);
  }
  return [...keys];
}
