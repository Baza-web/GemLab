"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Certificate,
  CertificatePrintHistory,
  CertificatePreviewResponse,
  GemstoneReportLayout,
  Laboratory,
  StyledCertificate,
} from "../../../../../lib/types";
import { CertificateDocument } from "../CertificateDocument";
import { isGrlLaboratory } from "../grlBranding";
import { StyleSheets } from "../StylePages";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** One thing that can be ticked and printed. */
interface PrintChoice {
  /** Short name in the page address: "?layouts=sapphire,card". */
  token: string;
  label: string;
  /** Recorded in the print history. */
  key: string;
  /** Small cards go to the card printer, in their own print job. */
  job: "paper" | "card";
  sizeMm: [number, number];
  /** Set for the laboratory's own design. */
  style?: StyledCertificate;
}

/** Up to this size a design is treated as a card, not a sheet of paper. */
const CARD_MAX_MM = [100, 70];

/** GRL's own layouts, in the Owner's "1, 2, 3" order. */
const GRL_CHOICES: PrintChoice[] = [
  { token: "sapphire", label: "1 Sapphire Report", key: "SAPPHIRE", job: "paper", sizeMm: [210, 297] },
  { token: "advanced", label: "2 Advanced Report", key: "ADVANCED", job: "paper", sizeMm: [99, 210] },
  { token: "card", label: "3 PVC Card", key: "PVC_CARD", job: "card", sizeMm: [85.6, 53.98] },
];
const PLAIN_CHOICE: PrintChoice = {
  token: "plain",
  label: "Plain certificate",
  key: "CERTIFICATE",
  job: "paper",
  sizeMm: [210, 297],
};

/** What this certificate can be printed as: the laboratory's own designs
 * first, then GRL's reports for GRL, or the plain certificate for others. */
function choicesFor(preview: CertificatePreviewResponse, laboratory: Laboratory | null): PrintChoice[] {
  const own = preview.styles.map((style): PrintChoice => {
    const { widthMm, heightMm } = style.layout;
    const small = Math.max(widthMm, heightMm) <= CARD_MAX_MM[0] && Math.min(widthMm, heightMm) <= CARD_MAX_MM[1];
    return {
      token: `style-${style.versionId}`,
      label: style.name,
      key: style.key,
      job: small ? "card" : "paper",
      sizeMm: [widthMm, heightMm],
      style,
    };
  });
  const grl = preview.certificate.type === "GEMSTONE_IDENTIFICATION" && isGrlLaboratory(laboratory);
  return [...own, ...(grl ? GRL_CHOICES : [PLAIN_CHOICE])];
}

function parseLayoutsParam(raw: string | null, choices: PrintChoice[]): PrintChoice[] {
  const tokens = (raw ?? "").split(",").map((token) => token.trim().toLowerCase());
  const found = choices.filter((choice) => tokens.includes(choice.token));
  if (found.length > 0) return found;
  const own = choices.filter((choice) => choice.style);
  return own.length > 0 ? own : choices.slice(0, 1);
}

function markFor(certificate: Certificate): string | null {
  if (certificate.status === "ISSUED") return null;
  if (certificate.status === "DRAFT" || certificate.status === "PENDING_APPROVAL") return "Draft";
  return certificate.status.toLowerCase();
}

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
  const [cardOverflowFields, setCardOverflowFields] = useState<string[]>([]);
  const [printStage, setPrintStage] = useState<PrintStage>("idle");
  const [printHistory, setPrintHistory] = useState<CertificatePrintHistory | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // Separate from "no photo on this certificate" (which stays printable) —
  // this is "there IS a photo but it failed to load", which must block
  // printing until it's resolved, never silently print a broken image.
  const [photoError, setPhotoError] = useState(false);
  const [photoRetryToken, setPhotoRetryToken] = useState(0);
  const docRef = useRef<HTMLDivElement>(null);

  const choices = useMemo(() => (preview ? choicesFor(preview, laboratory) : []), [preview, laboratory]);
  const selected = useMemo(() => parseLayoutsParam(searchParams.get("layouts"), choices), [choices, searchParams]);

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

  const toggleLayout = useCallback(
    (toggled: PrintChoice) => {
      setTickError(null);
      const has = selected.includes(toggled);
      if (has && selected.length === 1) {
        setTickError("At least one certificate must stay selected.");
        return;
      }
      const next = choices.filter((choice) => (choice === toggled ? !has : selected.includes(choice)));
      const qs = new URLSearchParams(searchParams.toString());
      qs.set("layouts", next.map((choice) => choice.token).join(","));
      router.replace(`${pathname}?${qs.toString()}`, { scroll: false });
    },
    [choices, pathname, router, searchParams, selected],
  );

  const paper = selected.filter((choice) => choice.job === "paper");
  const cards = selected.filter((choice) => choice.job === "card");
  const paperTicked = paper.length > 0;
  const cardTicked = cards.length > 0;
  // GRL's own reports, drawn together by CertificateDocument.
  const grlLayouts = selected.filter((choice) => GRL_CHOICES.includes(choice)).map((c) => c.key as GemstoneReportLayout);
  const grlPaperTicked = grlLayouts.some((key) => key !== "PVC_CARD");
  const grlCardTicked = grlLayouts.includes("PVC_CARD");
  const withTerms = grlPaperTicked && includeTerms;

  const printSummary = useMemo(() => {
    const name = (choice: PrintChoice) => choice.label.replace(/^\d /, "");
    const paperNames = [...paper.map(name), ...(withTerms ? ["Terms page"] : [])];
    const paperPart = paperNames.length > 0 ? `${paperNames.join(", ")} (paper)` : "";
    const cardPart = cards.length > 0 ? `${cards.map(name).join(", ")} (card printer)` : "";
    if (paperPart && cardPart) return `Will print: ${paperPart} · then ${cardPart}`;
    return paperPart || cardPart ? `Will print: ${paperPart || cardPart}` : "";
  }, [cards, paper, withTerms]);

  // Fires from each rendered copy's photo <img> (there can be more than
  // one on screen at once — e.g. Sapphire + Card both ticked, same
  // photo). Any copy reporting "loaded" clears the error; any copy
  // reporting "error" sets it — they all load the same URL so in
  // practice they agree, barring a transient blip.
  const handlePhotoStatus = useCallback((status: "loaded" | "error") => {
    setPhotoError(status === "error");
  }, []);
  // A design has several different pictures, so one that loads says nothing
  // about another that did not: only a retry clears this.
  const handleStylePicture = useCallback((status: "loaded" | "error") => {
    if (status === "error") setPhotoError(true);
  }, []);
  const handlePhotoRetry = useCallback(async () => {
    setPhotoError(false);
    // The addresses last five minutes, so ask for new ones first.
    await fetchCertificatePreview(params.id).then(setPreview, () => undefined);
    setPhotoRetryToken((v) => v + 1);
  }, [params.id]);

  // Print must never fire while an image is still mid-fetch (a half
  // -loaded photo/logo/QR can print blank) — wait for every <img> within
  // the certificate document to report loaded (or errored; an error is
  // surfaced separately via photoError and blocks the Print button
  // itself, so this is just a safety net against a slow-but-working load).
  const waitForImagesToLoad = useCallback(async () => {
    const root = docRef.current;
    if (!root) return;
    const images = Array.from(root.querySelectorAll("img"));
    await Promise.all(
      images.map((img) => {
        if (img.complete) return Promise.resolve();
        return new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        });
      }),
    );
  }, []);

  const runPrintJob = useCallback(
    async (job: "paper" | "card") => {
      await waitForImagesToLoad();
      // Logged for an ISSUED certificate only, before the print dialog
      // opens — best-effort and non-blocking: a failed log call must
      // never stop a lab from actually printing the certificate.
      if (preview?.certificate.status === "ISSUED") {
        recordCertificatePrintEvent(params.id, {
          layouts: (job === "card" ? cards : paper).map((choice) => choice.key),
          includedTerms: job === "paper" && withTerms,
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
    [cardTicked, cards, paper, params.id, preview, refreshPrintHistory, waitForImagesToLoad, withTerms],
  );

  const handlePrintClick = useCallback(() => {
    // The stone photo exists but failed to load — never print a blank/
    // broken slot where it should be; staff must retry first.
    if (photoError) return;
    if (printStage === "await-card") {
      runPrintJob("card");
      return;
    }
    if (paperTicked) {
      runPrintJob("paper");
    } else if (cardTicked) {
      runPrintJob("card");
    }
  }, [cardTicked, paperTicked, photoError, printStage, runPrintJob]);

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

  const { certificate } = preview;
  const severalChoices = choices.length > 1;
  const qrValue = certificate.qrIdentifier ? `${SITE_URL}/verify/qr/${certificate.qrIdentifier.qrCode}` : null;
  const ownStyles = selected.filter((choice) => choice.style);
  const plainTicked = selected.includes(PLAIN_CHOICE);
  const styleProblems =
    certificate.status === "DRAFT"
      ? [...new Set(preview.styles.flatMap((style) => style.layout.problems.map((problem) => problem.message)))]
      : [];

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
            {severalChoices
              ? "Tick any combination of certificates, then print — each shows exactly the data entered."
              : "This certificate has one printed layout."}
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
          {severalChoices && (
            <fieldset
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0 0.9rem",
                flexWrap: "wrap",
                border: "none",
                padding: 0,
                margin: 0,
                minWidth: 0,
              }}
            >
              <legend className="gl-sr-only">Printed certificates to include</legend>
              {choices.map((choice) => (
                <label
                  key={choice.token}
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
                    checked={selected.includes(choice)}
                    onChange={() => toggleLayout(choice)}
                    style={{ width: 18, height: 18 }}
                  />
                  {choice.label}
                </label>
              ))}
            </fieldset>
          )}
          {grlPaperTicked && (
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
              <input type="checkbox" checked={includeTerms} onChange={(e) => setIncludeTerms(e.target.checked)} />
              Include Terms &amp; Limitation page
            </label>
          )}
          {grlCardTicked && (
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
              <input type="checkbox" checked={bleed} onChange={(e) => setBleed(e.target.checked)} />
              Include 3&nbsp;mm bleed
            </label>
          )}
          <button
            type="button"
            className="gl-button"
            onClick={handlePrintClick}
            disabled={(!paperTicked && !cardTicked) || photoError}
            title={photoError ? "A picture could not be loaded — retry before printing" : undefined}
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
        {photoError && (
          <p
            className="gl-error"
            style={{
              margin: 0,
              fontSize: "0.8rem",
              display: "flex",
              alignItems: "center",
              gap: "0.6rem",
              justifyContent: "flex-end",
            }}
          >
            {ownStyles.length > 0 ? "A picture on this certificate" : "The stone photo"} could not be loaded. Try again
            before printing.
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={handlePhotoRetry}>
              Retry
            </button>
          </p>
        )}
        {severalChoices && printStage === "idle" && printSummary && (
          <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--gl-muted)" }}>{printSummary}</p>
        )}
        {grlCardTicked && cardOverflowFields.length > 0 && (
          <p className="gl-error" style={{ margin: 0, fontSize: "0.8rem", maxWidth: 420, textAlign: "right" }}>
            {cardOverflowFields.join(", ")} {cardOverflowFields.length === 1 ? "is" : "are"} too long for the PVC
            card at its smallest readable size — shorten the value or print a paper report instead.
          </p>
        )}
      </div>

      {printStage === "await-card" && (
        <div className="gl-card" data-print-hide="true" style={{ marginBottom: "1rem", padding: "0.9rem 1.1rem" }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            Step 2 of 2 — card. Load the card printer, then press &ldquo;Print card&rdquo;.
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

      {styleProblems.length > 0 && (
        <div className="gl-card" data-print-hide="true" role="status" style={{ marginBottom: "1rem", padding: "0.9rem 1.1rem" }}>
          <p style={{ margin: "0 0 0.4rem", fontWeight: 600 }}>This draft cannot be issued in your own design yet</p>
          <ul style={{ margin: 0, paddingLeft: "1.1rem", fontSize: "0.88rem", lineHeight: 1.5 }}>
            {styleProblems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div ref={docRef}>
        {ownStyles.map(
          (choice) =>
            choice.style && (
              <div key={choice.token} data-print-job-scope={choice.job} className="cert-style-group">
                <div className="grl-sheet-heading">
                  {choice.label} — {choice.sizeMm[0]} × {choice.sizeMm[1]} mm
                </div>
                <StyleSheets
                  layout={choice.style.layout}
                  pictures={choice.style.pictures}
                  qrValue={qrValue}
                  mark={markFor(certificate)}
                  onPictureStatus={handleStylePicture}
                  retryToken={photoRetryToken}
                />
              </div>
            ),
        )}
        {plainTicked && (
          <div data-print-job-scope="paper" className={ownStyles.length > 0 ? "cert-plain-after-style" : undefined}>
            <div className="cert-doc-screen-wrap">
              <CertificateDocument
                certificate={certificate}
                subject={preview.subject}
                laboratory={laboratory}
                selectedLayouts={[]}
              />
            </div>
          </div>
        )}
        {grlLayouts.length > 0 && (
          <CertificateDocument
            certificate={certificate}
            subject={preview.subject}
            laboratory={laboratory}
            selectedLayouts={grlLayouts}
            includeTerms={includeTerms}
            bleed={bleed}
            signatureUrl={preview.signatureUrl ?? undefined}
            onCardFieldsOverflowing={setCardOverflowFields}
            onPhotoStatusChange={handlePhotoStatus}
            photoRetryToken={photoRetryToken}
          />
        )}
      </div>
    </div>
  );
}
