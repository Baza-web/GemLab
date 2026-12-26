"use client";

import { useEffect, useRef, useState } from "react";
import { PenTool, Trash2, Upload } from "lucide-react";
import {
  ApiError,
  deleteLaboratorySignature,
  fetchLaboratorySignature,
  uploadLaboratorySignature,
} from "../../../lib/api";
import type { LaboratorySignature } from "../../../lib/types";
import { CertificateStylesCard } from "./CertificateStylesCard";
import { ClientEmailSettingsCard } from "./ClientEmailSettingsCard";

const MAX_SIGNATURE_BYTES = 500 * 1024;

export default function SettingsPage() {
  const [signature, setSignature] = useState<LaboratorySignature | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchLaboratorySignature()
      .then(setSignature)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 403) {
          setForbidden(true);
        } else {
          setError(err instanceof ApiError ? err.message : "Failed to load signature");
        }
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleFileChosen(file: File) {
    setError(null);
    if (file.type !== "image/png") {
      setError("Signature image must be a PNG file.");
      return;
    }
    if (file.size > MAX_SIGNATURE_BYTES) {
      setError("Signature image must be 500 KB or smaller.");
      return;
    }
    setBusy(true);
    try {
      const result = await uploadLaboratorySignature(file);
      setSignature(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to upload signature");
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleRemove() {
    setBusy(true);
    setError(null);
    try {
      await deleteLaboratorySignature();
      setSignature(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to remove signature");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Settings</h1>
          <p className="gl-page-subtitle">
            Laboratory-wide configuration used across every certificate your lab issues.
          </p>
        </div>
      </div>

      {error && <p className="gl-error">{error}</p>}

      <div className="gl-card">
        <h2 className="gl-card-title">
          <PenTool />
          Gemmologist signature
        </h2>
        <p className="gl-page-subtitle" style={{ marginTop: "-0.5rem", marginBottom: "1.25rem" }}>
          Shown on every <strong>ISSUED</strong> certificate whose design has a place for it. A DRAFT certificate never shows it. This
          image belongs only to your laboratory; it is never shared with or shown to any other
          laboratory on this platform.
        </p>

        {loading ? (
          <div className="gl-skeleton" style={{ height: 160 }} />
        ) : forbidden ? (
          <div className="gl-empty">
            <PenTool />
            <p className="gl-empty-title">You don&apos;t have permission to manage this</p>
            <p className="gl-empty-sub">Ask a laboratory Owner or Admin to upload or change the signature.</p>
          </div>
        ) : (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: "1rem",
                marginBottom: "1.25rem",
              }}
            >
              <div>
                <p className="gl-field-row-label" style={{ marginBottom: "0.5rem", fontWeight: 600 }}>
                  On a paper report (white)
                </p>
                <div
                  style={{
                    background: "#ffffff",
                    border: "1px solid var(--gl-border)",
                    borderRadius: "var(--gl-radius-sm)",
                    height: 140,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {signature ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={signature.url}
                      alt="Signature preview on white"
                      style={{ maxHeight: 90, maxWidth: "80%", objectFit: "contain" }}
                    />
                  ) : (
                    <span style={{ color: "#9a9a9a", fontSize: "0.85rem" }}>No signature uploaded</span>
                  )}
                </div>
              </div>
              <div>
                <p className="gl-field-row-label" style={{ marginBottom: "0.5rem", fontWeight: 600 }}>
                  On the PVC Card (black)
                </p>
                <div
                  style={{
                    background: "#0e0e10",
                    border: "1px solid var(--gl-border)",
                    borderRadius: "var(--gl-radius-sm)",
                    height: 140,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {signature ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={signature.url}
                      alt="Signature preview on black"
                      style={{
                        maxHeight: 90,
                        maxWidth: "80%",
                        objectFit: "contain",
                        // The same uploaded PNG is recolored per layout via
                        // CSS mask, exactly as the certificate print
                        // layouts do (see CardFront / SapphireReportSheet) —
                        // a faithful preview of what print will actually
                        // show, not just the raw uploaded ink-on-transparent
                        // PNG against a dark background.
                        WebkitMaskImage: `url(${signature.url})`,
                        maskImage: `url(${signature.url})`,
                        WebkitMaskSize: "contain",
                        maskSize: "contain",
                        WebkitMaskRepeat: "no-repeat",
                        maskRepeat: "no-repeat",
                        WebkitMaskPosition: "center",
                        maskPosition: "center",
                        background: "#f1e9d2",
                        width: "80%",
                        height: 90,
                      }}
                    />
                  ) : (
                    <span style={{ color: "#6a6a6a", fontSize: "0.85rem" }}>No signature uploaded</span>
                  )}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileChosen(file);
                }}
              />
              <button
                type="button"
                className="gl-button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload />
                {signature ? "Replace signature" : "Upload signature"}
              </button>
              {signature && (
                <button type="button" className="gl-button-secondary" disabled={busy} onClick={handleRemove}>
                  <Trash2 />
                  Remove
                </button>
              )}
            </div>
            <p className="gl-page-subtitle" style={{ marginTop: "0.75rem" }}>
              PNG only, transparent background, 500 KB maximum. For best results use dark ink on a
              transparent background — it&apos;s recolored automatically for each certificate layout.
            </p>
          </>
        )}
      </div>

      <CertificateStylesCard />

      <ClientEmailSettingsCard />
    </div>
  );
}
