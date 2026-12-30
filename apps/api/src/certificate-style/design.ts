import { BadRequestException } from "@nestjs/common";
import { CertificateType } from "@prisma/client";
import { findStyleField } from "./style-fields";
import { FONTS, FontKey, isFontKey } from "./fonts";

/**
 * A certificate style's design: page size, artwork and placed elements, all
 * positions in millimetres from the page's top left corner. It is data only.
 * `parseDesign` rebuilds it from a whitelist, so nothing else (HTML, CSS,
 * addresses) can ever reach a page through it.
 */
export interface StyleDesign {
  widthMm: number;
  heightMm: number;
  pages: StylePage[];
}

export interface StylePage {
  /** The clean artwork behind the elements; a file of this same style. */
  backgroundFileId: string | null;
  elements: StyleElement[];
}

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextLook {
  font: FontKey;
  sizePt: number;
  /** The smallest size it may shrink to before staff are told it is too long. */
  minSizePt: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  lineHeight: number;
  /** SHRINK keeps one line; WRAP uses more lines first, then shrinks. */
  fit: "SHRINK" | "WRAP";
  uppercase: boolean;
}

export interface FieldElement extends Box, TextLook {
  type: "field";
  field: string;
  prefix: string;
  suffix: string;
  /** Printed instead when the certificate has no value for the field. */
  emptyText: string;
  dateFormat: DateFormat;
  /** Show at least this many decimals (5.5 as 5.50); never rounds. */
  decimals: number | null;
}

export interface TextElement extends Box, TextLook {
  type: "text";
  text: string;
}

export interface PhotoElement extends Box {
  type: "photo";
  /** 0 is the first photo of the stone. */
  index: number;
  shape: "rect" | "round";
  fit: "contain" | "cover";
}

export interface ImageElement extends Box {
  type: "image";
  fileId: string;
}

export interface SignatureElement extends Box {
  type: "signature";
}

export interface QrElement extends Box {
  type: "qr";
}

export type StyleElement = FieldElement | TextElement | PhotoElement | ImageElement | SignatureElement | QrElement;

export const DATE_FORMATS = [
  "D MMMM YYYY",
  "D MMM YYYY",
  "MMMM D, YYYY",
  "DD/MM/YYYY",
  "DD.MM.YYYY",
  "DD-MM-YYYY",
  "MM/DD/YYYY",
  "YYYY-MM-DD",
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export const DESIGN_LIMITS = {
  minPageMm: 30,
  maxPageMm: 450,
  maxPages: 4,
  maxElementsPerPage: 80,
  minBoxMm: 1,
  minQrMm: 12,
  minSizePt: 3,
  maxSizePt: 120,
  maxText: 1500,
};

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
/** Control and direction-override characters never belong in printed text. */
// eslint-disable-next-line no-control-regex
const BAD_TEXT = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

type Raw = Record<string, unknown>;

class DesignReader {
  constructor(private readonly where: string) {}

  fail(what: string): never {
    throw new BadRequestException(`${this.where}: ${what}.`);
  }

  object(value: unknown, keys: string[]): Raw {
    if (typeof value !== "object" || value === null || Array.isArray(value)) this.fail("is not readable");
    const unknown = Object.keys(value as Raw).find((key) => !keys.includes(key));
    if (unknown !== undefined) this.fail(`has an unknown setting "${unknown.slice(0, 40)}"`);
    return value as Raw;
  }

  number(value: unknown, name: string, min: number, max: number): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      this.fail(`${name} must be a number from ${min} to ${max}`);
    }
    return Math.round(value * 100) / 100;
  }

  choice<T extends string>(value: unknown, name: string, options: readonly T[], fallback: T): T {
    if (value === undefined) return fallback;
    if (!options.includes(value as T)) this.fail(`${name} is not one of the choices`);
    return value as T;
  }

  flag(value: unknown, name: string): boolean {
    if (value === undefined) return false;
    if (typeof value !== "boolean") this.fail(`${name} must be yes or no`);
    return value;
  }

  text(value: unknown, name: string, max: number): string {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string" || value.length > max) this.fail(`${name} must be text of at most ${max} characters`);
    const clean = value.normalize("NFC").replace(/\r\n?/g, "\n");
    if (BAD_TEXT.test(clean)) this.fail(`${name} has a character that cannot be printed`);
    return clean;
  }

  list(value: unknown, min: number, max: number, what: string): unknown[] {
    if (!Array.isArray(value) || value.length < min || value.length > max) this.fail(`it can have ${min} to ${max} ${what}`);
    return value;
  }

  id(value: unknown, name: string): string {
    if (typeof value !== "string" || !ID.test(value)) this.fail(`${name} is missing`);
    return value;
  }
}

const BOX_KEYS = ["id", "type", "x", "y", "w", "h"];
const TEXT_KEYS = [
  "font",
  "sizePt",
  "minSizePt",
  "bold",
  "italic",
  "color",
  "align",
  "valign",
  "lineHeight",
  "fit",
  "uppercase",
];
const KEYS: Record<StyleElement["type"], string[]> = {
  field: [...BOX_KEYS, ...TEXT_KEYS, "field", "prefix", "suffix", "emptyText", "dateFormat", "decimals"],
  text: [...BOX_KEYS, ...TEXT_KEYS, "text"],
  photo: [...BOX_KEYS, "index", "shape", "fit"],
  image: [...BOX_KEYS, "fileId"],
  signature: BOX_KEYS,
  qr: BOX_KEYS,
};

function readTextLook(raw: Raw, r: DesignReader): TextLook {
  if (!isFontKey(raw.font)) r.fail("the lettering is not one of the choices");
  const font = raw.font;
  const sizePt = r.number(raw.sizePt, "the text size", DESIGN_LIMITS.minSizePt, DESIGN_LIMITS.maxSizePt);
  const minSizePt =
    raw.minSizePt === undefined
      ? Math.min(5, sizePt)
      : r.number(raw.minSizePt, "the smallest text size", DESIGN_LIMITS.minSizePt, DESIGN_LIMITS.maxSizePt);
  if (minSizePt > sizePt) r.fail("the smallest text size is bigger than the text size");
  if (typeof raw.color !== "string" || !COLOR.test(raw.color)) r.fail("the colour must look like #1a2b3c");
  return {
    font,
    sizePt,
    minSizePt,
    bold: r.flag(raw.bold, "bold"),
    // Not every typeface has a real italic; a slanted imitation would not
    // measure as calculated.
    italic: r.flag(raw.italic, "italic") && FONTS[font].italic,
    color: raw.color.toLowerCase(),
    align: r.choice(raw.align, "the alignment", ["left", "center", "right"], "left"),
    valign: r.choice(raw.valign, "the vertical position", ["top", "middle", "bottom"], "middle"),
    lineHeight: raw.lineHeight === undefined ? 1.2 : r.number(raw.lineHeight, "the line spacing", 1, 3),
    fit: r.choice(raw.fit, "the way long text fits", ["SHRINK", "WRAP"], "SHRINK"),
    uppercase: r.flag(raw.uppercase, "capitals"),
  };
}

function readElement(
  value: unknown,
  r: DesignReader,
  page: { widthMm: number; heightMm: number },
  type: CertificateType,
): StyleElement {
  const kind = (value as Raw | null)?.type;
  if (typeof kind !== "string" || !Object.prototype.hasOwnProperty.call(KEYS, kind)) r.fail("is of an unknown kind");
  const elementType = kind as StyleElement["type"];
  const raw = r.object(value, KEYS[elementType]);
  const box: Box = {
    id: r.id(raw.id, "its name"),
    x: r.number(raw.x, "the distance from the left", 0, page.widthMm),
    y: r.number(raw.y, "the distance from the top", 0, page.heightMm),
    w: r.number(raw.w, "the width", DESIGN_LIMITS.minBoxMm, page.widthMm),
    h: r.number(raw.h, "the height", DESIGN_LIMITS.minBoxMm, page.heightMm),
  };
  if (box.x + box.w > page.widthMm + 0.011 || box.y + box.h > page.heightMm + 0.011) {
    r.fail("reaches past the edge of the page");
  }
  switch (elementType) {
    case "field": {
      const field = typeof raw.field === "string" ? raw.field : "";
      if (!findStyleField(type, field)) r.fail("shows a detail this kind of certificate does not have");
      return {
        type: "field",
        ...box,
        ...readTextLook(raw, r),
        field,
        prefix: r.text(raw.prefix, "the text before", 60),
        suffix: r.text(raw.suffix, "the text after", 60),
        emptyText: r.text(raw.emptyText, "the text when empty", 60),
        dateFormat: r.choice(raw.dateFormat, "the date style", DATE_FORMATS, "D MMMM YYYY"),
        decimals:
          raw.decimals === undefined || raw.decimals === null
            ? null
            : Math.round(r.number(raw.decimals, "the number of decimals", 0, 4)),
      };
    }
    case "text": {
      const text = r.text(raw.text, "the text", DESIGN_LIMITS.maxText);
      if (!text.trim()) r.fail("has no text");
      return { type: "text", ...box, ...readTextLook(raw, r), text };
    }
    case "photo":
      return {
        type: "photo",
        ...box,
        index: raw.index === undefined ? 0 : Math.round(r.number(raw.index, "the photo number", 0, 5)),
        shape: r.choice(raw.shape, "the photo's shape", ["rect", "round"], "rect"),
        fit: r.choice(raw.fit, "the way the photo fits", ["contain", "cover"], "contain"),
      };
    case "image":
      return { type: "image", ...box, fileId: r.id(raw.fileId, "its picture") };
    case "signature":
      return { type: "signature", ...box };
    case "qr": {
      if (Math.abs(box.w - box.h) > 0.05) r.fail("the QR code must be square");
      if (box.w < DESIGN_LIMITS.minQrMm) r.fail(`the QR code must be at least ${DESIGN_LIMITS.minQrMm} mm wide to scan`);
      return { type: "qr", ...box };
    }
  }
}

/** Rebuilds a design from untrusted data, or explains what is wrong with it. */
export function parseDesign(value: unknown, type: CertificateType): StyleDesign {
  const r = new DesignReader("The design");
  const raw = r.object(value, ["widthMm", "heightMm", "pages"]);
  const size = {
    widthMm: r.number(raw.widthMm, "the page width", DESIGN_LIMITS.minPageMm, DESIGN_LIMITS.maxPageMm),
    heightMm: r.number(raw.heightMm, "the page height", DESIGN_LIMITS.minPageMm, DESIGN_LIMITS.maxPageMm),
  };
  const rawPages = r.list(raw.pages, 1, DESIGN_LIMITS.maxPages, "pages");
  const ids = new Set<string>();
  const pages = rawPages.map((entry, pageIndex): StylePage => {
    const pr = new DesignReader(`Page ${pageIndex + 1}`);
    const page = pr.object(entry, ["backgroundFileId", "elements"]);
    const elements = pr.list(page.elements, 0, DESIGN_LIMITS.maxElementsPerPage, "items");
    return {
      backgroundFileId:
        page.backgroundFileId === null || page.backgroundFileId === undefined
          ? null
          : pr.id(page.backgroundFileId, "the artwork"),
      elements: elements.map((element, index) => {
        const er = new DesignReader(`Page ${pageIndex + 1}, item ${index + 1}`);
        const read = readElement(element, er, size, type);
        if (ids.has(read.id)) er.fail("has the same name as another item");
        ids.add(read.id);
        return read;
      }),
    };
  });
  return { ...size, pages };
}

/** Every file the design draws, for checking that they are this style's own. */
export function designFileIds(design: StyleDesign): string[] {
  const ids = new Set<string>();
  for (const page of design.pages) {
    if (page.backgroundFileId) ids.add(page.backgroundFileId);
    for (const element of page.elements) {
      if (element.type === "image") ids.add(element.fileId);
    }
  }
  return [...ids];
}

/** What still stops a design from being shown to the laboratory. */
export function missingForSending(design: StyleDesign): string[] {
  const elements = design.pages.flatMap((page) => page.elements);
  const missing: string[] = [];
  if (!elements.some((element) => element.type === "qr")) {
    missing.push("Place the QR code. Without it nobody can check the certificate.");
  }
  if (!elements.some((element) => element.type === "field" && element.field === "certificate.number")) {
    missing.push("Place the certificate number.");
  }
  design.pages.forEach((page, index) => {
    if (!page.backgroundFileId && page.elements.length === 0) missing.push(`Page ${index + 1} is empty.`);
  });
  return missing;
}
