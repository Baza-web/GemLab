"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** Renders a QR code client-side (no external QR-image service — the
 * platform stays self-contained, per docs/qr-verification.md). */
export function QrCode({ value, size = 140 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(value, { width: size, margin: 1 })
      .then(setDataUrl)
      .catch(() => setDataUrl(null));
  }, [value, size]);

  if (!dataUrl) {
    return <div style={{ width: size, height: size }} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={dataUrl} alt="Certificate verification QR code" width={size} height={size} />;
}
