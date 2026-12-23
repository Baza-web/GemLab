"use client";

import { useEffect } from "react";

const SETTLE_MS = 350;
const GIVE_UP_MS = 20_000;
const FONT_WAIT_MS = 8_000;

/**
 * Tells the headless browser when the page is safe to print.
 *
 * Sets `data-render-ready="true"` on <html> once the fonts are in, every
 * image has loaded, the QR code has been drawn (when the layout has one)
 * and the DOM has stopped changing. If an image fails to load, or the QR
 * never appears, it sets `data-render-ready="false"` plus a short
 * `data-render-problem` — so a certificate is never archived with a
 * missing photo, logo or QR without anyone knowing. An empty page is a
 * problem too. `notPrinted` reports "not-printed": this laboratory has no
 * such sheet, and there is nothing to archive.
 */
export function RenderReady({ expectQr, notPrinted = false }: { expectQr: boolean; notPrinted?: boolean }) {
  useEffect(() => {
    const root = document.documentElement;
    if (notPrinted) {
      root.dataset.renderReady = "not-printed";
      return;
    }
    let finished = false;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (ok: boolean, problem?: string) => {
      if (finished) return;
      finished = true;
      observer.disconnect();
      clearTimeout(giveUpTimer);
      clearTimeout(settleTimer);
      if (problem) root.dataset.renderProblem = problem;
      root.dataset.renderReady = ok ? "true" : "false";
    };

    const describeImage = (image: HTMLImageElement): string => {
      try {
        const url = new URL(image.currentSrc || image.src, window.location.href);
        return url.origin === window.location.origin ? url.pathname : url.origin;
      } catch {
        return "an image";
      }
    };

    let fontsReady = false;
    const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
    Promise.race([
      fonts ? fonts.ready : Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
    ]).then(() => {
      fontsReady = true;
      schedule();
    });

    const check = () => {
      if (finished || !fontsReady) return;
      const images = Array.from(document.images);
      if (images.some((image) => !image.complete)) {
        return;
      }
      const broken = images.find((image) => image.naturalWidth === 0);
      if (broken) {
        finish(false, `an image did not load (${describeImage(broken)})`);
        return;
      }
      if (expectQr && !images.some((image) => image.src.startsWith("data:image/"))) {
        return;
      }
      const sheet = document.querySelector("[data-render-layout]");
      if (!sheet || sheet.getBoundingClientRect().height < 1) {
        finish(false, "the page came out empty");
        return;
      }
      finish(true);
    };

    const schedule = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(check, SETTLE_MS);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
    document.addEventListener("load", schedule, true);
    document.addEventListener("error", schedule, true);

    const giveUpTimer = setTimeout(() => {
      const pending = Array.from(document.images).find((image) => !image.complete);
      finish(
        false,
        pending
          ? `an image did not finish loading (${describeImage(pending)})`
          : expectQr
            ? "the QR code was not drawn"
            : "the page did not settle",
      );
    }, GIVE_UP_MS);

    schedule();
    return () => {
      finished = true;
      observer.disconnect();
      clearTimeout(giveUpTimer);
      clearTimeout(settleTimer);
      document.removeEventListener("load", schedule, true);
      document.removeEventListener("error", schedule, true);
    };
  }, [expectQr, notPrinted]);

  return null;
}
