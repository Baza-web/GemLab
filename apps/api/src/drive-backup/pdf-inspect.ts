/**
 * Just enough PDF reading to sanity-check what the renderer produced
 * before it is uploaded: is it a PDF at all, how many pages, how big are
 * they. Chromium writes page objects and their /MediaBox uncompressed, so
 * a scan of the bytes is sufficient — this is a guard against uploading a
 * blank or wrong-sized document, not a general PDF parser.
 */
export interface PdfInfo {
  pages: number;
  /** One entry per page, in millimetres, rounded to 0.1 mm. */
  pageSizesMm: Array<{ widthMm: number; heightMm: number }>;
}

const POINTS_PER_MM = 72 / 25.4;

export function isPdf(buffer: Buffer): boolean {
  return buffer.length > 8 && buffer.subarray(0, 5).toString("latin1") === "%PDF-";
}

export function inspectPdf(buffer: Buffer): PdfInfo {
  if (!isPdf(buffer)) {
    return { pages: 0, pageSizesMm: [] };
  }
  const text = buffer.toString("latin1");
  const pages = (text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  const pageSizesMm: PdfInfo["pageSizesMm"] = [];
  const mediaBox = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/g;
  let match: RegExpExecArray | null;
  while ((match = mediaBox.exec(text)) !== null) {
    const width = Number(match[3]) - Number(match[1]);
    const height = Number(match[4]) - Number(match[2]);
    pageSizesMm.push({
      widthMm: Math.round((width / POINTS_PER_MM) * 10) / 10,
      heightMm: Math.round((height / POINTS_PER_MM) * 10) / 10,
    });
  }
  return { pages, pageSizesMm };
}
