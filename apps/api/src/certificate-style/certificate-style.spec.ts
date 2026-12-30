import { CertificateType } from "@prisma/client";
import { getMetadataStorage } from "class-validator";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import sharp from "sharp";
import { CERTIFICATE_DATA_DTO_BY_TYPE } from "../certificate/certificate-data-dto-map";
import { styleLayoutKey, styleVersionIdFromKey } from "./certificate-style-print.service";
import { designFileIds, FieldElement, missingForSending, parseDesign, TextElement } from "./design";
import { FONT_WIDTHS } from "./font-metrics.generated";
import { FONTS, textWidthMm } from "./fonts";
import { styleFieldsFor } from "./style-fields";
import { cleanPicture, detectUploadType, pdfPages } from "./style-file";
import { fitText, layoutStyle, picturesOf } from "./style-layout";
import { fieldText, formatDate, sampleSource, StyleSource } from "./style-values";

const TYPE = CertificateType.GEMSTONE_IDENTIFICATION;
const LAB = { name: "Moonstone Bay Gem Laboratory", legalName: null, timezone: "Asia/Colombo" };
const text = { font: "arimo", sizePt: 10, color: "#000000" };
const field = (id: string, key: string, more: object = {}) => ({
  id,
  type: "field",
  field: key,
  x: 10,
  y: 10,
  w: 60,
  h: 6,
  ...text,
  ...more,
});
const design = (...elements: object[]) => ({ widthMm: 210, heightMm: 148, pages: [{ backgroundFileId: null, elements }] });
const parsed = (...elements: object[]) => parseDesign(design(...elements), TYPE);

describe("parseDesign", () => {
  it("rebuilds a design with its defaults", () => {
    const [element] = parsed(field("a", "certificate.number")).pages[0].elements;
    expect(element).toMatchObject({ fit: "SHRINK", align: "left", valign: "middle", minSizePt: 5, bold: false, suffix: "" });
  });

  it.each([
    ["an unknown setting", field("a", "certificate.number", { style: "position:fixed" }), /unknown setting "style"/],
    ["a kind that does not exist", { id: "a", type: "html", x: 0, y: 0, w: 5, h: 5 }, /unknown kind/],
    ["an inherited name as a kind", { id: "a", type: "constructor", x: 0, y: 0, w: 5, h: 5 }, /unknown kind/],
    ["a colour that is really CSS", field("a", "certificate.number", { color: "red;}" }), /colour/],
    ["a typeface that is not offered", field("a", "certificate.number", { font: "constructor" }), /lettering/],
    ["another certificate kind's detail", field("a", "data.pearlType"), /does not have/],
    ["a box past the edge", field("a", "certificate.number", { x: 160 }), /past the edge/],
    ["a number sent as text", field("a", "certificate.number", { x: "10" }), /must be a number/],
    ["a smallest size above the size", field("a", "certificate.number", { minSizePt: 12 }), /smallest text size/],
    ["text that reverses itself", { id: "a", type: "text", x: 0, y: 0, w: 5, h: 5, ...text, text: "a\u202eb" }, /cannot be printed/],
    ["a QR code too small to scan", { id: "a", type: "qr", x: 0, y: 0, w: 8, h: 8 }, /at least 12 mm/],
    ["a QR code that is not square", { id: "a", type: "qr", x: 0, y: 0, w: 20, h: 15 }, /square/],
    ["a picture named by an address", { id: "a", type: "image", x: 0, y: 0, w: 20, h: 15, fileId: "https://x.test/a.png" }, /picture/],
  ])("refuses %s", (_, element, message) => {
    expect(() => parsed(element)).toThrow(message);
  });

  it("refuses two elements with one name, five pages and a missing page size", () => {
    expect(() => parsed(field("a", "certificate.number"), field("a", "lab.name"))).toThrow(/same name/);
    expect(() => parseDesign({ ...design(), pages: Array(5).fill(design().pages[0]) }, TYPE)).toThrow(/1 to 4 pages/);
    expect(() => parseDesign({ pages: [] }, TYPE)).toThrow(/page width/);
  });

  it("names the files a design draws, and what is missing before it is sent", () => {
    const value = parseDesign(
      {
        ...design(),
        pages: [{ backgroundFileId: "f1", elements: [{ id: "i", type: "image", x: 0, y: 0, w: 9, h: 9, fileId: "f2" }] }],
      },
      TYPE,
    );
    expect(designFileIds(value)).toEqual(["f1", "f2"]);
    expect(missingForSending(value).join(" ")).toMatch(/QR code.*certificate number/);
  });
});

describe("fields", () => {
  it("offers every detail of every certificate form, and nothing the form does not have", () => {
    for (const [type, dto] of Object.entries(CERTIFICATE_DATA_DTO_BY_TYPE)) {
      const properties = new Set(
        getMetadataStorage()
          .getTargetValidationMetadatas(dto, "", false, false)
          .map((entry) => `data.${entry.propertyName}`),
      );
      const offered = styleFieldsFor(type as CertificateType)
        .map((entry) => entry.key)
        .filter((key) => key.startsWith("data."));
      expect(new Set(offered)).toEqual(properties);
    }
  });

  const source = (values: StyleSource["values"]): StyleSource => ({
    timezone: "Asia/Colombo",
    values,
    photoDocumentIds: [],
    signatureDocumentId: null,
  });
  const show = (more: object, values: StyleSource["values"]) =>
    fieldText(parsed(field("a", "data.weightCarats", more)).pages[0].elements[0] as FieldElement, TYPE, source(values));

  it("adds zeros to a weight but never rounds it", () => {
    expect(show({ decimals: 2, suffix: " ct" }, { "data.weightCarats": 5.5 })).toBe("5.50 ct");
    expect(show({ decimals: 2 }, { "data.weightCarats": 5.125 })).toBe("5.125");
    expect(show({}, { "data.weightCarats": 1208.25 })).toBe("1208.25");
  });

  it("prints the chosen words, without the unit, when there is no value", () => {
    expect(show({ suffix: " ct", emptyText: "-" }, {})).toBe("-");
    expect(show({ suffix: " ct" }, { "data.weightCarats": null })).toBe("");
  });

  it("writes the date in the laboratory's own time zone", () => {
    // 19:00 in London is already the next day in Colombo.
    expect(formatDate("2026-03-04T19:00:00.000Z", "D MMMM YYYY", "Asia/Colombo")).toBe("5 March 2026");
    expect(formatDate("2026-03-04T19:00:00.000Z", "DD/MM/YYYY", "UTC")).toBe("04/03/2026");
    expect(formatDate("2026-03-04T19:00:00.000Z", "MMMM D, YYYY", "Not/AZone")).toBe("March 4, 2026");
  });
});

describe("fitText", () => {
  const lookOf = (more: object) => {
    const element = { id: "a", type: "text", text: "x", x: 10, y: 10, w: 60, h: 6, ...text, ...more };
    return parsed(element).pages[0].elements[0] as TextElement;
  };

  it("keeps the designed size when the text fits", () => {
    expect(fitText("Blue Sapphire", lookOf({}), { w: 60, h: 6 })).toEqual({ lines: ["Blue Sapphire"], sizePt: 10, fits: true });
  });

  it("prints a long line smaller, still inside its box", () => {
    const value = "Pinkish-Orange Sapphire (Padparadscha)";
    const result = fitText(value, lookOf({}), { w: 45, h: 6 });
    expect(result.fits).toBe(true);
    expect(result.sizePt).toBeLessThan(10);
    expect(textWidthMm(value, lookOf({}), result.sizePt)).toBeLessThanOrEqual(45);
  });

  it("says so when even the smallest size is too big, and keeps every word", () => {
    const value = "Pinkish-Orange Sapphire (Padparadscha)";
    expect(fitText(value, lookOf({ minSizePt: 9 }), { w: 30, h: 6 })).toEqual({ lines: [value], sizePt: 9, fits: false });
  });

  it("uses more lines first, and never drops a word", () => {
    const value = "Indications of heating with minor residue in healed fissures";
    const result = fitText(value, lookOf({ fit: "WRAP" }), { w: 45, h: 15 });
    expect(result).toMatchObject({ sizePt: 10, fits: true });
    expect(result.lines.length).toBeGreaterThan(1);
    expect(result.lines.join(" ")).toBe(value);
  });

  it("breaks a word longer than the line only at the smallest size", () => {
    const value = "A".repeat(120);
    const result = fitText(value, lookOf({ fit: "WRAP", minSizePt: 6 }), { w: 30, h: 30 });
    expect(result.sizePt).toBe(6);
    expect(result.lines.join("")).toBe(value);
    expect(result.fits).toBe(true);
  });
});

describe("layoutStyle", () => {
  it("reports a detail that does not fit and a letter that cannot be printed", () => {
    const value = parsed(field("a", "data.origin", { w: 20, minSizePt: 9 }), field("b", "data.species", { y: 30 }));
    const source = sampleSource(TYPE, "long", LAB);
    source.values["data.species"] = "Corundum \u{1F48E}";
    const { problems } = layoutStyle(value, TYPE, source);
    expect(problems.map((problem) => [problem.elementId, problem.code, problem.field])).toEqual([
      ["a", "TOO_LONG", "data.origin"],
      ["b", "UNPRINTABLE", "data.species"],
    ]);
  });

  it("only asks for pictures the certificate has", () => {
    const value = parsed(
      { id: "p", type: "photo", x: 0, y: 0, w: 20, h: 20 },
      { id: "s", type: "signature", x: 30, y: 0, w: 20, h: 20 },
    );
    const source = sampleSource(TYPE, "normal", LAB);
    expect(picturesOf(layoutStyle(value, TYPE, source))).toEqual([]);
    const full = { ...source, photoDocumentIds: ["d1", "d2"], signatureDocumentId: "d3" };
    expect(picturesOf(layoutStyle(value, TYPE, full))).toEqual(["photo:d1", "signature:d3"]);
  });
});

describe("typefaces", () => {
  const web = join(__dirname, "../../../gemlabos");

  it("has the measurements, the files and the licence of each one offered", () => {
    const css = readFileSync(join(web, "src/app/certificate-fonts.css"), "utf8");
    for (const [key, { italic }] of Object.entries(FONTS)) {
      expect(existsSync(join(web, `public/certificate-fonts/LICENSE-${key}.txt`))).toBe(true);
      expect(css).toContain(`"cert-${key}"`);
      for (const weight of [400, 700]) {
        expect(FONT_WIDTHS[`${key}-${weight}-normal`]?.length).toBeGreaterThan(0);
        expect(Boolean(FONT_WIDTHS[`${key}-${weight}-italic`])).toBe(italic);
      }
    }
    for (const [, path] of css.matchAll(/url\(["']?\/(certificate-fonts\/[^"')]+)/g)) {
      expect(existsSync(join(web, "public", path))).toBe(true);
    }
  });
});

describe("uploads", () => {
  const picture = () => sharp({ create: { width: 40, height: 20, channels: 3, background: "#336699" } });

  it("goes by a file's contents, not its name", async () => {
    expect(detectUploadType(await picture().png().toBuffer())).toBe("png");
    expect(detectUploadType(await picture().jpeg().toBuffer())).toBe("jpeg");
    expect(detectUploadType(Buffer.from("%PDF-1.7 and the rest of it"))).toBe("pdf");
    expect(detectUploadType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(detectUploadType(Buffer.from("<html><script>1</script></html>"))).toBeNull();
    expect(detectUploadType(Buffer.from("GIF89a0000000000000000"))).toBeNull();
  });

  it("writes a picture again: turned upright, without its hidden data", async () => {
    const sent = await picture()
      .withExif({ IFD0: { Copyright: "secret place" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const clean = await cleanPicture(sent, "jpeg");
    expect([clean.widthPx, clean.heightPx]).toEqual([20, 40]);
    expect((await sharp(clean.buffer).metadata()).exif).toBeUndefined();
  });

  it("refuses damaged pictures and PDFs with a plain sentence", async () => {
    const png = await picture().png().toBuffer();
    await expect(cleanPicture(png.subarray(0, 40), "png")).rejects.toThrow(/could not be read/);
    await expect(pdfPages(Buffer.from("%PDF-1.7 nothing useful in here"))).rejects.toThrow(/PDF could not be read/);
  }, 30_000);
});

it("turns a style version into a layout name and back", () => {
  expect(styleLayoutKey("cmy42tgy7000914kvt3yj0vhv")).toMatch(/^[A-Z][A-Z0-9_]{0,39}$/);
  expect(styleVersionIdFromKey(styleLayoutKey("cmy42tgy7000914kvt3yj0vhv"))).toBe("cmy42tgy7000914kvt3yj0vhv");
  expect(styleVersionIdFromKey("SAPPHIRE")).toBeNull();
});
