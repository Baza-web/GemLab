"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ChevronUp, Printer } from "lucide-react";
import {
  ApiError,
  fetchCertificatePreview,
  fetchCertificatePrintHistory,
  fetchMyLaboratory,
  recordCertificatePrintEvent,
} from "../../../../../lib/api";
import type {
  CertificatePrintHistory,
  CertificatePreviewResponse,
  GemstoneReportLayout,
  Laboratory,
} from "../../../../../lib/types";
import { CertificateDocument } from "../CertificateDocument";

/** URL token <-> layout key — kept separate from the internal key so the
 * URL stays readable ("?layouts=sapphire,advanced,card") independent of
 * how the layout keys are spelled internally. */
const URL_TOKEN_TO_LAYOUT: Record<string, GemstoneReportLayout> = {
  sapphire: "SAPPHIRE",
  advanced: "ADVANCED",
  card: "PVC_CARD",
};
const LAYOUT_TO_URL_TOKEN: Record<GemstoneReportLayout, string> = {
  SAPPHIRE: "sapphire",
  ADVANCED: "advanced",
  PVC_CARD: "card",
};
/** The Owner's "1, 2, 3" order — selection is always normalized to this
 * order regardless of the order checkboxes were ticked in. */
const LAYOUT_ORDER: GemstoneReportLayout[] = ["SAPPHIRE", "ADVANCED", "PVC_CARD"];

function parseLayoutsParam(raw: string | null): GemstoneReportLayout[] {
  if (!raw) return ["SAPPHIRE"];
  const found = raw
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .map((t) => URL_TOKEN_TO_LAYOUT[t])
    .filter((v): v is GemstoneReportLayout => Boolean(v));
  const unique = LAYOUT_ORDER.filter((l) => found.includes(l));
  return unique.length > 0 ? unique : ["SAPPHIRE"];
}

const LAYOUT_LABELS: Record<GemstoneReportLayout, string> = {
  SAPPHIRE: "1 Sapphire Report",
  ADVANCED: "2 Advanced Report",
  PVC_CARD: "3 PVC Card",
};

type PrintStage = "idle" | "await-card";

export default function CertificatePreviewPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [preview, setPreview] = useState<CertificatePreviewResponse | null>(null);
  const [laboratory, setLaboratory] = useState<Laboratory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bleed, setBleed] = useState(false);
  const [includeTerms, setIncludeTerms] = useState(true);
  const [tickError, setTickError] = useState<string | null>(null);
  const [printStage, setPrintStage] = useState<PrintStage>("idle");
  const [printHistory, setPrintHistory] = useState<CertificatePrintHistory | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const selectedLayouts = useMemo(() => parseLayoutsParam(searchParams.get("layouts")), [searchParams]);

  const refreshPrintHistory = useCallback(() => {
    fetchCertificatePrintHistory(params.id)
      .then(setPrintHistory)
      // Best-effort only — the "Printed N times" line simply doesn't show
      // if this fails; it must never block viewing or printing.
      .catch(() => {});
  }, [params.id]);

  useEffect(() => {
    Promise.all([fetchCertificatePreview(params.id), fetchMyLaboratory()])
      .then(([previewRes, lab]) => {
        setPreview(previewRes);
        setLaboratory(lab);
        if (previewRes.certificate.status === "ISSUED") {
          refreshPrintHistory();
        }
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load certificate preview"))
      .finally(() => setLoading(false));
  }, [params.id, refreshPrintHistory]);

  const writeLayoutsToUrl = useCallback(
    (next: GemstoneReportLayout[]) => {
      const qs = new URLSearchParams(searchParams.toString());
      qs.set("layouts", next.map((l) => LAYOUT_TO_URL_TOKEN[l]).join(","));
      router.replace(`${pathname}?${qs.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const toggleLayout = useCallback(
    (key: GemstoneReportLayout) => {
      setTickError(null);
      const has = selectedLayouts.includes(key);
      if (has && selectedLayouts.length === 1) {
        setTickError("At least one certificate must stay selected.");
        return;
      }
      const next = has ? selectedLayouts.filter((l) => l !== key) : LAYOUT_ORDER.filter(
        (l) => l === key || selectedLayouts.includes(l),
      );
      writeLayoutsToUrl(next);
    },
    [selectedLayouts, writeLayoutsToUrl],
  );

  const paperTicked = selectedLayouts.includes("SAPPHIRE") || selectedLayouts.includes("ADVANCED");
  const cardTicked = selectedLayouts.includes("PVC_CARD");

  const printSummary = useMemo(() => {
    const paperNames: string[] = [];
    if (selectedLayouts.includes("SAPPHIRE")) paperNames.push("Sapphire Report");
    if (selectedLayouts.includes("ADVANCED")) paperNames.push("Advanced Report");
    if (paperNames.length > 0 && includeTerms) paperNames.push("Terms page");
    const paperPart = paperNames.length > 0 ? `${paperNames.join(", ")} (paper)` : "";
    const cardPart = cardTicked ? "PVC Card (card printer)" : "";
    if (paperPart && cardPart) return `Will print: ${paperPart} · then ${cardPart}`;
    if (paperPart) return `Will print: ${paperPart}`;
    if (cardPart) return `Will print: ${cardPart}`;
    return "";
  }, [cardTicked, includeTerms, selectedLayouts]);

  const runPrintJob = useCallback(
    (job: "paper" | "card") => {
      // Logged for an ISSUED certificate only, before the print dialog
      // opens — best-effort and non-blocking: a failed log call must
      // never stop a lab from actually printing the certificate.
      if (preview?.certificate.status === "ISSUED") {
        const jobLayouts =
          job === "card" ? ["PVC_CARD"] : selectedLayouts.filter((l) => l !== "PVC_CARD");
        recordCertificatePrintEvent(params.id, {
          layouts: jobLayouts,
          includedTerms: job === "paper" && includeTerms,
        })
          .then(refreshPrintHistory)
          .catch((err) => console.error("Failed to record print event (printing continues anyway):", err));
      }

      const root = document.documentElement;
      root.setAttribute("data-print-job", job);
      const onAfterPrint = () => {
        root.removeAttribute("data-print-job");
        window.removeEventListener("afterprint", onAfterPrint);
        setPrintStage(job === "paper" && cardTicked ? "await-card" : "idle");
      };
      window.addEventListener("afterprint", onAfterPrint);
      window.print();
    },
    [cardTicked, includeTerms, params.id, preview, refreshPrintHistory, selectedLayouts],
  );

  const handlePrintClick = useCallback(() => {
    if (printStage === "await-card") {
      runPrintJob("card");
      return;
    }
    if (paperTicked) {
      runPrintJob("paper");
    } else if (cardTicked) {
      runPrintJob("card");
    }
  }, [cardTicked, paperTicked, printStage, runPrintJob]);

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
              ? "Tick any combination of certificates, then print — each shows exactly the data entered."
              : "This certificate type has one fixed printed layout."}
          </p>
          {preview.certificate.status === "ISSUED" && printHistory && printHistory.count > 0 && (
            <div style={{ marginTop: "0.5rem" }}>
              <button
                type="button"
                onClick={() => setHistoryOpen((v) => !v)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.3rem",
                  fontSize: "0.82rem",
                  color: "var(--gl-fg-muted)",
                  background: "none",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                }}
              >
                Printed {printHistory.count} time{printHistory.count === 1 ? "" : "s"}
                {printHistory.lastPrintedAt && (
                  <> · last on {new Date(printHistory.lastPrintedAt).toLocaleString()}</>
                )}
                {historyOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
              {historyOpen && (
                <ul style={{ marginTop: "0.4rem", paddingLeft: "1.1rem", fontSize: "0.8rem", color: "var(--gl-fg-muted)" }}>
                  {printHistory.events.map((event) => (
                    <li key={event.id}>
                      {new Date(event.createdAt).toLocaleString()} — {event.layouts.join(", ") || "—"} by{" "}
                      {event.userName}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {/* A plain block-level sibling, not a flex item of .gl-page-header's
          row — position: sticky is unreliable on a flex item whose flex
          container cross-aligns (align-items: flex-end here), so the tick
          boxes + Print button live in their own block container instead. */}
      <div
        className="gl-sticky-actions"
        data-print-hide="true"
        style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.5rem" }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.9rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
          {isGemstoneType && (
            <fieldset
              style={{ display: "flex", alignItems: "center", gap: "0.9rem", border: "none", padding: 0, margin: 0 }}
            >
              <legend className="gl-sr-only">Printed certificates to include</legend>
              {LAYOUT_ORDER.map((key) => (
                <label
                  key={key}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.4rem",
                    fontSize: "0.86rem",
                    minHeight: 44,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selectedLayouts.includes(key)}
                    onChange={() => toggleLayout(key)}
                    style={{ width: 18, height: 18 }}
                  />
                  {LAYOUT_LABELS[key]}
                </label>
              ))}
            </fieldset>
          )}
          {isGemstoneType && paperTicked && (
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
              <input type="checkbox" checked={includeTerms} onChange={(e) => setIncludeTerms(e.target.checked)} />
              Include Terms &amp; Limitation page
            </label>
          )}
          {isGemstoneType && cardTicked && (
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
              <input type="checkbox" checked={bleed} onChange={(e) => setBleed(e.target.checked)} />
              Include 3&nbsp;mm bleed
            </label>
          )}
          <button
            type="button"
            className="gl-button"
            onClick={handlePrintClick}
            disabled={!paperTicked && !cardTicked}
          >
            <Printer />
            {printStage === "await-card" ? "Print card" : "Print"}
          </button>
        </div>
        {tickError && (
          <p className="gl-error" style={{ margin: 0, fontSize: "0.8rem" }}>
            {tickError}
          </p>
        )}
        {isGemstoneType && printStage === "idle" && printSummary && (
          <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--gl-muted)" }}>{printSummary}</p>
        )}
      </div>

      {isGemstoneType && printStage === "await-card" && (
        <div className="gl-card" data-print-hide="true" style={{ marginBottom: "1rem", padding: "0.9rem 1.1rem" }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            Step 2 of 2 — PVC card. Load the card printer, then press &ldquo;Print card&rdquo;.
          </p>
          <button
            type="button"
            className="gl-button-secondary gl-button-sm"
            style={{ marginTop: "0.6rem" }}
            onClick={() => setPrintStage("idle")}
          >
            Skip
          </button>
        </div>
      )}

      {isGemstoneType ? (
        <CertificateDocument
          certificate={preview.certificate}
          subject={preview.subject}
          laboratory={laboratory}
          selectedLayouts={selectedLayouts}
          includeTerms={includeTerms}
          bleed={bleed}
        />
      ) : (
        <div className="cert-doc-screen-wrap">
          <CertificateDocument
            certificate={preview.certificate}
            subject={preview.subject}
            laboratory={laboratory}
            selectedLayouts={selectedLayouts}
          />
        </div>
      )}
    </div>
  );
}
