import { BadRequestException } from "@nestjs/common";
import sharp, { type Sharp } from "sharp";
import { Worker } from "worker_threads";

/**
 * Turns an uploaded certificate sample or artwork into plain pictures.
 *
 * Only JPEG, PNG and PDF are taken, recognised by their first bytes and never
 * by name. Nothing in the file is ever run or shown as sent: a picture is
 * decoded and written again (which also drops location and camera data), and a
 * PDF's pages are painted to pictures in a separate thread that is stopped if
 * it takes too long.
 */
export const STYLE_UPLOAD = {
  maxFileBytes: 15 * 1024 * 1024,
  maxFiles: 6,
  /** nginx takes 30 MB per request (docs, DEPLOY.md). */
  maxTotalBytes: 28 * 1024 * 1024,
  maxPdfPages: 4,
  pdfDpi: 300,
  maxInputPixels: 60_000_000,
  maxEdgePx: 5400,
  pdfTimeoutMs: 45_000,
};

export type StyleUploadType = "jpeg" | "png" | "pdf";

export interface StylePicture {
  buffer: Buffer;
  contentType: "image/png" | "image/jpeg";
  widthPx: number;
  heightPx: number;
  /** Paper size, when the file states one (a PDF page). */
  widthMm: number | null;
  heightMm: number | null;
}

export function detectUploadType(buffer: Buffer): StyleUploadType | null {
  if (buffer.length < 16) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  if (buffer.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  return null;
}

async function encode(image: Sharp, wantPng: boolean): Promise<Omit<StylePicture, "widthMm" | "heightMm">> {
  const resized = image
    .resize({ width: STYLE_UPLOAD.maxEdgePx, height: STYLE_UPLOAD.maxEdgePx, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb");
  if (wantPng) {
    const png = await resized.clone().png({ compressionLevel: 6 }).toBuffer({ resolveWithObject: true });
    if (png.data.length <= STYLE_UPLOAD.maxFileBytes || png.info.channels === 4) {
      return { buffer: png.data, contentType: "image/png", widthPx: png.info.width, heightPx: png.info.height };
    }
  }
  const jpeg = await resized
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 93, chromaSubsampling: "4:4:4" })
    .toBuffer({ resolveWithObject: true });
  return { buffer: jpeg.data, contentType: "image/jpeg", widthPx: jpeg.info.width, heightPx: jpeg.info.height };
}

/** Decodes a JPEG or PNG and writes it again as a clean picture. */
export async function cleanPicture(buffer: Buffer, type: "jpeg" | "png"): Promise<StylePicture> {
  try {
    const image = sharp(buffer, { limitInputPixels: STYLE_UPLOAD.maxInputPixels, failOn: "error" }).rotate();
    return { ...(await encode(image, type === "png")), widthMm: null, heightMm: null };
  } catch {
    throw new BadRequestException("This picture could not be read. It may be damaged or too large. Try saving it again.");
  }
}

interface WorkerPage {
  widthPt: number;
  heightPt: number;
  width: number;
  height: number;
  data: Uint8Array;
}

// Runs in its own thread, so a slow or hostile PDF cannot hold up the API.
const PDF_WORKER = `
const { parentPort, workerData } = require("worker_threads");
(async () => {
  const { PDFiumLibrary } = require(workerData.library);
  const library = await PDFiumLibrary.init();
  let document;
  try {
    document = await library.loadDocument(workerData.pdf);
  } catch (error) {
    parentPort.postMessage({ unreadable: true });
    return;
  }
  const pageCount = document.getPageCount();
  const pages = [];
  for (let i = 0; i < Math.min(pageCount, workerData.maxPages); i += 1) {
    const page = document.getPage(i);
    const { originalWidth, originalHeight } = page.getOriginalSize();
    let scale = workerData.dpi / 72;
    scale = Math.min(scale, workerData.maxEdge / Math.max(originalWidth, originalHeight));
    const image = await page.render({ scale, render: "bitmap" });
    pages.push({ widthPt: originalWidth, heightPt: originalHeight, width: image.width, height: image.height, data: image.data });
  }
  parentPort.postMessage({ pageCount, pages });
})().catch(() => parentPort.postMessage({ unreadable: true }));
`;

const PDF_UNREADABLE =
  "This PDF could not be read. If it is locked with a password, save it without one, or send a photo or scan instead.";

/** Paints a PDF's pages to pictures, at print quality. */
export async function pdfPages(pdf: Buffer): Promise<StylePicture[]> {
  const worker = new Worker(PDF_WORKER, {
    eval: true,
    workerData: {
      library: require.resolve("@hyzyla/pdfium"),
      pdf: new Uint8Array(pdf),
      maxPages: STYLE_UPLOAD.maxPdfPages,
      dpi: STYLE_UPLOAD.pdfDpi,
      maxEdge: STYLE_UPLOAD.maxEdgePx,
    },
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  });
  const answer = await new Promise<{ unreadable?: boolean; pageCount?: number; pages?: WorkerPage[] }>((resolve) => {
    const timer = setTimeout(() => resolve({ unreadable: true }), STYLE_UPLOAD.pdfTimeoutMs);
    const done = (value: { unreadable?: boolean }) => {
      clearTimeout(timer);
      resolve(value);
    };
    worker.once("message", done);
    worker.once("error", () => done({ unreadable: true }));
    worker.once("exit", () => done({ unreadable: true }));
  });
  void worker.terminate();
  if (answer.unreadable || !answer.pages || answer.pages.length === 0) {
    throw new BadRequestException(PDF_UNREADABLE);
  }
  if ((answer.pageCount ?? 0) > STYLE_UPLOAD.maxPdfPages) {
    throw new BadRequestException(`This PDF has ${answer.pageCount} pages. Send at most ${STYLE_UPLOAD.maxPdfPages}.`);
  }
  const mm = (points: number) => Math.round((points / 72) * 25.4 * 100) / 100;
  const pictures: StylePicture[] = [];
  for (const page of answer.pages) {
    const image = sharp(Buffer.from(page.data.buffer, page.data.byteOffset, page.data.byteLength), {
      raw: { width: page.width, height: page.height, channels: 4 },
    }).flatten({ background: "#ffffff" });
    pictures.push({ ...(await encode(image, true)), widthMm: mm(page.widthPt), heightMm: mm(page.heightPt) });
  }
  return pictures;
}
