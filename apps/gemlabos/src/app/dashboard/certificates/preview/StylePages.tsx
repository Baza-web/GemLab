"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import type { LaidOutItem, LaidOutStyle } from "../../../../lib/types";
import "../../../certificate-fonts.css";
import "./stylePages.css";

/**
 * Draws a certificate in a laboratory's own design, true size in mm. The API
 * has already decided every line, size and place (style-layout.ts), so the
 * builder, the preview, the print and the archived PDF are the same drawing.
 */
export function StylePages({
  layout,
  pictures,
  qrValue,
  mark = null,
  markInPrintOnly = false,
  placeholders = false,
  onPictureStatus,
  retryToken = 0,
}: {
  layout: LaidOutStyle;
  pictures: Record<string, string>;
  /** The address in the QR code. Null draws a crossed-out stand-in: a real
   * code exists only once a certificate is issued. */
  qrValue: string | null;
  /** Printed across every page, e.g. "Draft" or "Revoked". */
  mark?: string | null;
  /** The mark only shows on paper, so it does not get in the way on screen. */
  markInPrintOnly?: boolean;
  /** Show where a missing photo or signature will go (while designing). */
  placeholders?: boolean;
  onPictureStatus?: (status: "loaded" | "error") => void;
  retryToken?: number;
}) {
  const pageName = `cert-style-${Math.round(layout.widthMm * 100)}-${Math.round(layout.heightMm * 100)}`;
  return (
    <>
      <style>{`@media print { @page ${pageName} { size: ${layout.widthMm}mm ${layout.heightMm}mm; margin: 0; } }`}</style>
      {layout.pages.map((page, index) => (
        <div
          key={index}
          className="cert-style-page"
          data-style-page={index + 1}
          style={{ width: `${layout.widthMm}mm`, height: `${layout.heightMm}mm`, page: pageName } as React.CSSProperties}
        >
          {page.background && (
            <Picture
              className="cert-style-background"
              url={pictures[page.background]}
              onStatus={onPictureStatus}
              retryToken={retryToken}
            />
          )}
          {page.items.map((item) => (
            <div
              key={item.id}
              className="cert-style-item"
              data-element={item.id}
              style={{ left: `${item.x}mm`, top: `${item.y}mm`, width: `${item.w}mm`, height: `${item.h}mm` }}
            >
              <Item
                item={item}
                pictures={pictures}
                qrValue={qrValue}
                placeholders={placeholders}
                onPictureStatus={onPictureStatus}
                retryToken={retryToken}
              />
            </div>
          ))}
          {mark && (
            <div className={`cert-style-mark${markInPrintOnly ? " is-print-only" : ""}`} aria-hidden="true">
              <span style={{ fontSize: `${Math.min(layout.widthMm, layout.heightMm * 1.4) * 0.13}mm` }}>{mark}</span>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

const PX_PER_MM = 96 / 25.4;

/**
 * The pages on a dark table, as the preview screens show them. True size,
 * except on a screen narrower than the paper, where they start out fitted to
 * the screen and can be switched to true size. Print is always true size.
 */
export function StyleSheets(props: React.ComponentProps<typeof StylePages>) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const [trueSize, setTrueSize] = useState(false);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const fit = room ? Math.min(1, room / (props.layout.widthMm * PX_PER_MM)) : 1;
  const zoom = trueSize ? 1 : fit;
  return (
    <>
      {fit < 1 && (
        <button
          type="button"
          className="gl-button-secondary cert-style-size"
          data-print-hide="true"
          onClick={() => setTrueSize((v) => !v)}
        >
          {trueSize ? "Fit to screen" : `Show true size (${props.layout.widthMm} × ${props.layout.heightMm} mm)`}
        </button>
      )}
      <div className="cert-style-stack" ref={box}>
        <div className="cert-style-zoom" style={{ zoom }}>
          <StylePages {...props} />
        </div>
      </div>
    </>
  );
}

const PLACEHOLDER = { photo: "Stone photo", signature: "Signature", image: "Picture" };

function Item({
  item,
  pictures,
  qrValue,
  placeholders,
  onPictureStatus,
  retryToken,
}: {
  item: LaidOutItem;
  pictures: Record<string, string>;
  qrValue: string | null;
  placeholders: boolean;
  onPictureStatus?: (status: "loaded" | "error") => void;
  retryToken: number;
}) {
  if (item.type === "qr") return <StyleQr value={qrValue} />;
  if (item.type === "picture") {
    if (!item.image) {
      return placeholders ? (
        <div className={`cert-style-placeholder${item.round ? " is-round" : ""}`}>{PLACEHOLDER[item.what]}</div>
      ) : null;
    }
    return (
      <Picture
        url={pictures[item.image]}
        onStatus={onPictureStatus}
        retryToken={retryToken}
        style={{ objectFit: item.fit, borderRadius: item.round ? "50%" : undefined }}
      />
    );
  }
  return (
    <>
      {item.lines.map((line, index) => (
        <div
          key={index}
          className="cert-style-line"
          style={{
            top: `${item.topMm + index * item.lineHeightMm}mm`,
            height: `${item.lineHeightMm}mm`,
            lineHeight: `${item.lineHeightMm}mm`,
            fontFamily: `"cert-${item.font}", "cert-arimo", sans-serif`,
            fontSize: `${item.sizePt}pt`,
            fontWeight: item.bold ? 700 : 400,
            fontStyle: item.italic ? "italic" : "normal",
            color: item.color,
            textAlign: item.align,
          }}
        >
          {line}
        </div>
      ))}
    </>
  );
}

function Picture({
  url,
  className = "cert-style-picture",
  style,
  onStatus,
  retryToken,
}: {
  url: string | undefined;
  className?: string;
  style?: React.CSSProperties;
  onStatus?: (status: "loaded" | "error") => void;
  retryToken: number;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- private, short-lived signed address
    <img
      key={retryToken}
      className={className}
      style={style}
      src={url}
      alt=""
      draggable={false}
      onLoad={() => onStatus?.("loaded")}
      onError={() => onStatus?.("error")}
    />
  );
}

/** Drawn as lines, not dots, so it stays sharp at any print resolution. */
function StyleQr({ value }: { value: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    QRCode.toString(value ?? "PREVIEW-NOT-ISSUED", { type: "svg", margin: 2, errorCorrectionLevel: "M" })
      .then((svg) => current && setSrc(`data:image/svg+xml,${encodeURIComponent(svg)}`))
      .catch(() => current && setSrc(null));
    return () => {
      current = false;
    };
  }, [value]);
  return (
    <div className="cert-style-qr">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src} alt={value ? "QR code to check this certificate" : "Stand-in for the QR code"} />}
      {!value && <span>Not issued</span>}
    </div>
  );
}
