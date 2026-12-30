import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import type { Browser, BrowserContext } from "playwright-core";
import { CertificateStylePrintService } from "../certificate-style/certificate-style-print.service";
import { DriveBackupConfig } from "./drive-backup.config";
import { inspectPdf, isPdf, PdfInfo } from "./pdf-inspect";
import { RENDER_TOKEN_HEADER } from "./render-token.guard";
import { RenderTokenService } from "./render-token.service";

/** One printable layout, as published by GemlabOS's layout adapter
 * (`apps/gemlabos/src/app/render/printLayouts.tsx`, served as JSON at
 * `/render/layouts`). The API knows nothing else about the layouts. */
export interface PrintLayout {
  key: string;
  fileLabel: string;
  page: { widthMm: number; heightMm: number };
  pageCount: number;
}

export interface RenderedPdf {
  pdf: Buffer;
  info: PdfInfo;
  /** Set when the PDF is usable but not quite what the adapter promised
   * (e.g. a different page count). Surfaced on the backup row. */
  warning: string | null;
}

/** A render that did not produce a usable PDF. `message` is safe to show. */
export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderError";
  }
}

const NAVIGATION_TIMEOUT_MS = 30_000;
const READY_TIMEOUT_MS = 30_000;
const PDF_TIMEOUT_MS = 30_000;
const TOTAL_TIMEOUT_MS = 100_000;
const LAYOUTS_CACHE_MS = 60_000;
const LAYOUT_KEY = /^[A-Z][A-Z0-9_]{0,39}$/;
const GOOGLE_FONT_ORIGINS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];

/**
 * Prints a certificate layout to PDF by loading GemlabOS's render-only
 * route in headless Chromium and calling `page.pdf()` — the same React
 * components and the same print CSS a staff member prints from the
 * Preview screen, so the archived PDF is what prints.
 *
 *  - One browser process, launched lazily and reused; a fresh, isolated
 *    browser context per render; context (and its page) always closed.
 *  - One render at a time (a mutex), hard timeouts on navigation,
 *    readiness and PDF generation, and an overall deadline.
 *  - The URL is built from RENDER_BASE_URL (environment) + the certificate
 *    id + a layout key validated against the adapter's own list. Nothing
 *    in it comes from a request.
 *  - The browser may only load from RENDER_BASE_URL, the object-storage
 *    endpoint (signed photo URLs), Google Fonts (the certificate fonts)
 *    and any origin listed in RENDER_ALLOWED_ORIGINS. Everything else is
 *    aborted, so a laboratory-controlled URL (e.g. a logo) cannot be used
 *    to make this server fetch arbitrary internal addresses.
 *  - The render token is attached, as a header, to the single navigation
 *    request only.
 */
@Injectable()
export class CertificatePdfRenderer implements OnModuleDestroy {
  private readonly logger = new Logger(CertificatePdfRenderer.name);
  private browser: Browser | null = null;
  private launching: Promise<Browser> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private layoutsCache: { at: number; layouts: Record<string, PrintLayout[]> } | null = null;

  constructor(
    private readonly config: DriveBackupConfig,
    private readonly renderTokens: RenderTokenService,
    private readonly certificateStyles: CertificateStylePrintService,
  ) {}

  /** Null when PDFs can be produced; otherwise why not. */
  unavailableReason(): string | null {
    return this.config.rendererUnavailableReason();
  }

  async onModuleDestroy(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    this.launching = null;
    await browser?.close().catch(() => undefined);
  }

  /** Everything that may be printed for one certificate: its laboratory's
   * own designs it was issued in, then the layouts GemlabOS has for its type. */
  async layoutsFor(certificate: { id: string; laboratoryId: string; type: string }): Promise<PrintLayout[]> {
    const [own, standard] = await Promise.all([
      this.certificateStyles.printLayouts(certificate.laboratoryId, certificate.id),
      this.standardLayoutsFor(certificate.type),
    ]);
    return [...own, ...standard];
  }

  /** The printed layouts that exist for a certificate type, straight from
   * GemlabOS's adapter. */
  private async standardLayoutsFor(certificateType: string): Promise<PrintLayout[]> {
    const now = Date.now();
    if (!this.layoutsCache || now - this.layoutsCache.at > LAYOUTS_CACHE_MS) {
      this.layoutsCache = { at: now, layouts: await this.fetchLayouts() };
    }
    return this.layoutsCache.layouts[certificateType] ?? [];
  }

  private async fetchLayouts(): Promise<Record<string, PrintLayout[]>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let body: unknown;
    try {
      const response = await fetch(`${this.config.renderBaseUrl}/render/layouts`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.ok) {
        throw new RenderError(`the render service answered HTTP ${response.status} for the layout list`);
      }
      body = await response.json();
    } catch (error) {
      if (error instanceof RenderError) {
        throw error;
      }
      throw new RenderError("the render service (GemlabOS) could not be reached");
    } finally {
      clearTimeout(timer);
    }

    const raw = (body as { layouts?: unknown })?.layouts;
    if (!raw || typeof raw !== "object") {
      throw new RenderError("the render service returned an unreadable layout list");
    }
    const result: Record<string, PrintLayout[]> = {};
    for (const [type, list] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      result[type] = list.slice(0, 12).flatMap((entry): PrintLayout[] => {
        const candidate = entry as Partial<PrintLayout> | null;
        const widthMm = Number(candidate?.page?.widthMm);
        const heightMm = Number(candidate?.page?.heightMm);
        const pageCount = Number(candidate?.pageCount);
        if (
          !candidate ||
          typeof candidate.key !== "string" ||
          !LAYOUT_KEY.test(candidate.key) ||
          typeof candidate.fileLabel !== "string" ||
          !candidate.fileLabel.trim() ||
          !(widthMm > 0) ||
          !(heightMm > 0) ||
          !(pageCount >= 1)
        ) {
          return [];
        }
        return [
          { key: candidate.key, fileLabel: candidate.fileLabel.trim().slice(0, 80), page: { widthMm, heightMm }, pageCount },
        ];
      });
    }
    return result;
  }

  /** `null` when this certificate's laboratory does not print the layout. */
  render(certificate: { id: string; laboratoryId: string }, layout: PrintLayout): Promise<RenderedPdf | null> {
    // Serialise renders: one page at a time keeps memory flat and makes the
    // timeouts mean something.
    const run = this.queue.then(() => this.renderWithDeadline(certificate, layout));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async renderWithDeadline(
    certificate: { id: string; laboratoryId: string },
    layout: PrintLayout,
  ): Promise<RenderedPdf | null> {
    const reason = this.unavailableReason();
    if (reason) {
      throw new RenderError(reason);
    }
    if (!LAYOUT_KEY.test(layout.key)) {
      throw new RenderError("unknown layout");
    }

    let context: BrowserContext | null = null;
    let deadline: NodeJS.Timeout | undefined;
    try {
      const browser = await this.getBrowser();
      context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
      const work = this.renderInContext(context, certificate, layout);
      const timeout = new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new RenderError("rendering took too long")), TOTAL_TIMEOUT_MS);
      });
      return await Promise.race([work, timeout]);
    } catch (error) {
      if (error instanceof RenderError) {
        throw error;
      }
      // Playwright errors can quote URLs; keep only their class.
      this.logger.warn(`PDF render failed (${layout.key}): ${error instanceof Error ? error.name : "unknown error"}`);
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      throw new RenderError(timedOut ? "the render page did not finish loading in time" : "the PDF renderer failed");
    } finally {
      if (deadline) clearTimeout(deadline);
      await context?.close().catch(() => undefined);
    }
  }

  private async renderInContext(
    context: BrowserContext,
    certificate: { id: string; laboratoryId: string },
    layout: PrintLayout,
  ): Promise<RenderedPdf | null> {
    const renderOrigin = new URL(this.config.renderBaseUrl).origin;
    const allowedOrigins = this.allowedOrigins(renderOrigin);
    const token = this.renderTokens.mint(certificate.id, certificate.laboratoryId);
    const blocked = new Set<string>();

    await context.route("**/*", async (route) => {
      const request = route.request();
      let origin: string;
      try {
        origin = new URL(request.url()).origin;
      } catch {
        return route.abort("blockedbyclient");
      }
      if (!allowedOrigins.has(origin)) {
        blocked.add(origin);
        return route.abort("blockedbyclient");
      }
      if (origin === renderOrigin && request.isNavigationRequest()) {
        return route.continue({ headers: { ...request.headers(), [RENDER_TOKEN_HEADER]: token } });
      }
      return route.continue();
    });

    const page = await context.newPage();
    const url = `${this.config.renderBaseUrl}/render/certificates/${encodeURIComponent(certificate.id)}?layout=${encodeURIComponent(layout.key)}`;

    const response = await page.goto(url, { waitUntil: "load", timeout: NAVIGATION_TIMEOUT_MS });
    if (!response || response.status() !== 200) {
      throw new RenderError(`the render page answered HTTP ${response ? response.status() : "nothing"}`);
    }

    // The render route sets data-render-ready once fonts, every image and
    // the QR code have settled ("true"), or reports what did not load.
    // (Expressions are passed as strings: they run in the page, and this
    // package is compiled without DOM typings.)
    await page.waitForFunction("document.documentElement.dataset.renderReady !== undefined", undefined, {
      timeout: READY_TIMEOUT_MS,
    });
    const state = (await page.evaluate(
      "({ ready: document.documentElement.dataset.renderReady || '', problem: document.documentElement.dataset.renderProblem || '' })",
    )) as { ready: string; problem: string };
    if (state.ready === "not-printed") {
      return null;
    }
    if (state.ready !== "true") {
      const blockedNote = blocked.size > 0 ? ` (blocked origin: ${Array.from(blocked).slice(0, 3).join(", ")})` : "";
      throw new RenderError(`${(state.problem || "the page did not finish rendering").slice(0, 160)}${blockedNote}`);
    }

    await page.emulateMedia({ media: "print" });
    const pdf = await Promise.race([
      page.pdf({ preferCSSPageSize: true, printBackground: true }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new RenderError("PDF generation took too long")), PDF_TIMEOUT_MS).unref(),
      ),
    ]);
    await page.close().catch(() => undefined);

    if (!isPdf(pdf)) {
      throw new RenderError("the renderer did not produce a PDF");
    }
    const info = inspectPdf(pdf);
    if (info.pages < 1) {
      throw new RenderError("the renderer produced an empty PDF");
    }

    const warnings: string[] = [];
    if (info.pages !== layout.pageCount) {
      warnings.push(
        `The ${layout.fileLabel} PDF came out as ${info.pages} page${info.pages === 1 ? "" : "s"} instead of ${layout.pageCount} - please check how it prints`,
      );
    }
    const first = info.pageSizesMm[0];
    if (
      first &&
      (Math.abs(first.widthMm - layout.page.widthMm) > 1 || Math.abs(first.heightMm - layout.page.heightMm) > 1)
    ) {
      warnings.push(
        `The ${layout.fileLabel} PDF page is ${first.widthMm} x ${first.heightMm} mm instead of ${layout.page.widthMm} x ${layout.page.heightMm} mm - please check how it prints`,
      );
    }
    return { pdf, info, warning: warnings.length > 0 ? warnings.join("; ") : null };
  }

  private allowedOrigins(renderOrigin: string): Set<string> {
    const origins = new Set<string>([renderOrigin, ...GOOGLE_FONT_ORIGINS]);
    const candidates = [process.env.STORAGE_ENDPOINT, ...this.config.renderExtraAllowedOrigins];
    for (const candidate of candidates) {
      if (!candidate) continue;
      try {
        origins.add(new URL(candidate).origin);
      } catch {
        // Ignore an unparsable entry rather than widen anything.
      }
    }
    return origins;
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser?.isConnected()) {
      return this.browser;
    }
    if (!this.launching) {
      this.launching = (async () => {
        // Loaded lazily so a server without the renderer configured never
        // touches the browser driver at all.
        const { chromium } = await import("playwright-core");
        const browser = await chromium.launch({
          executablePath: this.config.chromiumPath,
          headless: true,
          args: this.config.chromiumNoSandbox ? ["--no-sandbox"] : [],
          timeout: 30_000,
          // The browser driver would otherwise install its own SIGINT /
          // SIGTERM / SIGHUP handlers, and its SIGTERM handler closes the
          // browser but leaves the process running — so the API would
          // stop answering "docker stop" the moment the first PDF had
          // been made. The API keeps its normal signal behaviour; the
          // browser is a child on a pipe and exits with it.
          handleSIGINT: false,
          handleSIGTERM: false,
          handleSIGHUP: false,
        });
        browser.on("disconnected", () => {
          if (this.browser === browser) {
            this.browser = null;
          }
        });
        this.browser = browser;
        return browser;
      })().finally(() => {
        this.launching = null;
      });
    }
    try {
      return await this.launching;
    } catch (error) {
      this.logger.warn(`Could not start Chromium: ${error instanceof Error ? error.name : "unknown error"}`);
      throw new RenderError("the PDF renderer could not start (check CHROMIUM_PATH)");
    }
  }
}
