"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { ApiError, fetchCertificatePreview, fetchMyLaboratory } from "../../../../../lib/api";
import type { CertificatePreviewResponse, GemstoneReportLayout, Laboratory } from "../../../../../lib/types";
import { CertificateDocument } from "../CertificateDocument";

export default function CertificatePreviewPage() {
  const params = useParams<{ id: string }>();
  const [preview, setPreview] = useState<CertificatePreviewResponse | null>(null);
  const [laboratory, setLaboratory] = useState<Laboratory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gemstoneLayout, setGemstoneLayout] = useState<GemstoneReportLayout>("SAPPHIRE");

  useEffect(() => {
    Promise.all([fetchCertificatePreview(params.id), fetchMyLaboratory()])
      .then(([previewRes, lab]) => {
        setPreview(previewRes);
        setLaboratory(lab);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load certificate preview"))
      .finally(() => setLoading(false));
  }, [params.id]);

  if (loading) {
    return (
      <div>
        <div className="gl-skeleton" style={{ height: 32, width: 240, marginBottom: "1rem" }} />
        <div className="gl-skeleton" style={{ height: 600 }} />
      </div>
    );
  }

  if (error || !preview) {
    return (
      <div>
        <Link href="/dashboard/certificates" className="gl-button-secondary gl-button-sm">
          <ArrowLeft />
          Back to Issue Certificates
        </Link>
        <p className="gl-error" style={{ marginTop: "1rem" }}>
          {error ?? "Certificate not found"}
        </p>
      </div>
    );
  }

  const isGemstoneType = preview.certificate.type === "GEMSTONE_IDENTIFICATION";

  return (
    <div>
      <div className="gl-page-header" data-print-hide="true">
        <div>
          <Link
            href="/dashboard/certificates"
            className="gl-button-secondary gl-button-sm"
            style={{ marginBottom: "0.75rem" }}
          >
            <ArrowLeft />
            Back to Issue Certificates
          </Link>
          <h1 className="gl-page-title">Certificate Preview</h1>
          <p className="gl-page-subtitle">
            {isGemstoneType
              ? "Choose a printed layout, then print — both show exactly the data entered."
              : "This certificate type has one fixed printed layout."}
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
          {isGemstoneType && (
            <div className="gl-tabs" role="tablist" aria-label="Printed layout">
              <button
                type="button"
                role="tab"
                aria-selected={gemstoneLayout === "SAPPHIRE"}
                className={`gl-tab${gemstoneLayout === "SAPPHIRE" ? " active" : ""}`}
                onClick={() => setGemstoneLayout("SAPPHIRE")}
              >
                Sapphire Report
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={gemstoneLayout === "ADVANCED"}
                className={`gl-tab${gemstoneLayout === "ADVANCED" ? " active" : ""}`}
                onClick={() => setGemstoneLayout("ADVANCED")}
              >
                Advanced Report
              </button>
            </div>
          )}
          <button type="button" className="gl-button" onClick={() => window.print()}>
            <Printer />
            Print
          </button>
        </div>
      </div>

      <div className="cert-doc-screen-wrap">
        <CertificateDocument
          certificate={preview.certificate}
          subject={preview.subject}
          laboratory={laboratory}
          gemstoneLayout={gemstoneLayout}
        />
      </div>
    </div>
  );
}
