"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, CircleCheck, Clock, FileX2, Printer, Search } from "lucide-react";
import { ApiError, fetchCertificate, hasPermission, searchCertificates } from "../../../../lib/api";
import {
  CERTIFICATE_TYPE_LABELS,
  certificateBadgeClass,
  type Certificate,
  type CertificateSearchResult,
} from "../../../../lib/types";
import { RevokeCertificateDialog } from "../RevokeCertificateDialog";

type SearchState =
  | { kind: "empty" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "no-match" }
  | { kind: "results"; matches: CertificateSearchResult[] }
  | { kind: "exact"; certificate: Certificate };

function StatusIcon({ status }: { status: Certificate["status"] }) {
  if (status === "ISSUED" || status === "AMENDED") return <CircleCheck size={13} />;
  if (status === "REVOKED" || status === "SUPERSEDED" || status === "CANCELLED") return <FileX2 size={13} />;
  return <Clock size={13} />;
}

export default function FindAndReprintPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialQ = searchParams.get("q") ?? "";

  const [query, setQuery] = useState(initialQ);
  const [state, setState] = useState<SearchState>({ kind: "empty" });
  const inputRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const runSearch = useCallback(async (raw: string) => {
    const q = raw.trim();
    const qs = new URLSearchParams(window.location.search);
    if (q) {
      qs.set("q", q);
    } else {
      qs.delete("q");
    }
    router.replace(`/dashboard/certificates/find${qs.toString() ? `?${qs.toString()}` : ""}`, { scroll: false });

    if (q.length === 0) {
      setState({ kind: "empty" });
      return;
    }
    if (q.length < 3) {
      setState({ kind: "error", message: "Type at least 3 characters to search." });
      return;
    }

    const mySeq = ++requestSeq.current;
    setState({ kind: "loading" });
    try {
      const res = await searchCertificates(q);
      if (mySeq !== requestSeq.current) return; // a newer search is in flight

      if (res.exactMatch) {
        const full = await fetchCertificate(res.exactMatch.id);
        if (mySeq !== requestSeq.current) return;
        setState({ kind: "exact", certificate: full });
        return;
      }
      if (res.matches.length === 0) {
        setState({ kind: "no-match" });
        return;
      }
      setState({ kind: "results", matches: res.matches });
    } catch (err) {
      if (mySeq !== requestSeq.current) return;
      setState({
        kind: "error",
        message: err instanceof ApiError ? err.message : "Could not search right now. Please try again.",
      });
    }
  }, [router]);

  // Run the search for whatever ?q= was in the URL on first load (e.g. a
  // bookmarked or shared search link), then once more on every submit.
  useEffect(() => {
    if (initialQ) {
      void runSearch(initialQ);
    }
    // Only ever on mount — subsequent runs come from handleSubmit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runSearch(query);
  }

  function openResult(id: string) {
    fetchCertificate(id)
      .then((full) => setState({ kind: "exact", certificate: full }))
      .catch((err) =>
        setState({
          kind: "error",
          message: err instanceof ApiError ? err.message : "Could not open that certificate.",
        }),
      );
  }

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Find &amp; Reprint</h1>
          <p className="gl-page-subtitle">
            Look up a certificate by its number if a customer has lost it, then reprint the original — exactly
            as issued, with the same number and QR code.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="gl-card" style={{ marginBottom: "1.25rem" }}>
        <div className="gl-field">
          <label htmlFor="find-cert-number">Certificate number</label>
          <input
            id="find-cert-number"
            ref={inputRef}
            type="text"
            inputMode="text"
            autoComplete="off"
            placeholder="LAB-2026-000005"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ fontSize: "1.15rem", padding: "0.8rem 1rem" }}
          />
        </div>
        <button type="submit" className="gl-button" style={{ marginTop: "0.75rem" }}>
          <Search />
          Find
        </button>
      </form>

      {state.kind === "loading" && (
        <div className="gl-skeleton" style={{ height: 120 }} />
      )}

      {state.kind === "error" && (
        <div className="gl-card">
          <p className="gl-error" style={{ margin: 0 }}>
            {state.message}
          </p>
          <button
            type="button"
            className="gl-button-secondary gl-button-sm"
            style={{ marginTop: "0.6rem" }}
            onClick={() => void runSearch(query)}
          >
            Retry
          </button>
        </div>
      )}

      {state.kind === "no-match" && (
        <div className="gl-empty gl-card">
          <Search />
          <p className="gl-empty-title">No certificate with that number in this laboratory</p>
          <p className="gl-empty-sub">Check the number on the customer&rsquo;s receipt or the QR page.</p>
        </div>
      )}

      {state.kind === "results" && (
        <div className="gl-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Number</th>
                <th>Type</th>
                <th>Subject</th>
                <th>Issue date</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {state.matches.map((m) => (
                <tr key={m.id}>
                  <td style={{ fontWeight: 600 }}>{m.certificateNumber ?? "—"}</td>
                  <td>{CERTIFICATE_TYPE_LABELS[m.type]}</td>
                  <td>{m.subjectSummary}</td>
                  <td>{m.issuedAt ? new Date(m.issuedAt).toLocaleDateString() : "—"}</td>
                  <td>
                    <span className={certificateBadgeClass(m.status)}>
                      <StatusIcon status={m.status} />
                      {m.status}
                    </span>
                  </td>
                  <td>
                    <button type="button" className="gl-button-secondary gl-button-sm" onClick={() => openResult(m.id)}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {state.kind === "exact" && (
        <ResultDetail
          certificate={state.certificate}
          onUpdated={(updated) => setState({ kind: "exact", certificate: updated })}
        />
      )}
    </div>
  );
}

function ResultDetail({
  certificate,
  onUpdated,
}: {
  certificate: Certificate;
  onUpdated: (updated: Certificate) => void;
}) {
  const [revoking, setRevoking] = useState(false);
  const isRevoked = certificate.status === "REVOKED";
  const isSuperseded = certificate.status === "SUPERSEDED";
  const canReprint = certificate.status === "ISSUED" || certificate.status === "AMENDED" || isRevoked;
  const canRevoke =
    (certificate.status === "ISSUED" || certificate.status === "AMENDED") && hasPermission("certificate:revoke");
  const subjectLabel =
    (certificate.data.variety as string | undefined) ||
    (certificate.data.species as string | undefined) ||
    (certificate.data.itemDescription as string | undefined) ||
    "—";

  return (
    <div className="gl-card">
      <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginBottom: "0.75rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.3rem" }}>{certificate.certificateNumber}</h2>
        <span className={certificateBadgeClass(certificate.status)}>
          <StatusIcon status={certificate.status} />
          {certificate.status}
        </span>
      </div>

      <dl style={{ display: "grid", gridTemplateColumns: "140px 1fr", rowGap: "0.4rem", fontSize: "0.9rem" }}>
        <dt style={{ color: "var(--gl-fg-muted)" }}>Type</dt>
        <dd style={{ margin: 0 }}>{CERTIFICATE_TYPE_LABELS[certificate.type]}</dd>
        <dt style={{ color: "var(--gl-fg-muted)" }}>Subject</dt>
        <dd style={{ margin: 0 }}>{subjectLabel}</dd>
        <dt style={{ color: "var(--gl-fg-muted)" }}>Issue date</dt>
        <dd style={{ margin: 0 }}>{certificate.issuedAt ? new Date(certificate.issuedAt).toLocaleDateString() : "—"}</dd>
        <dt style={{ color: "var(--gl-fg-muted)" }}>Issued by</dt>
        <dd style={{ margin: 0 }}>{certificate.issuedByUser?.fullName ?? "—"}</dd>
      </dl>

      {(isRevoked || isSuperseded) && (
        <div
          style={{
            marginTop: "1rem",
            padding: "0.75rem 1rem",
            border: "1px solid var(--gl-danger, #c0392b)",
            borderRadius: "var(--gl-radius-sm)",
            color: "var(--gl-danger, #c0392b)",
          }}
        >
          <p style={{ margin: 0, display: "flex", alignItems: "center", gap: "0.4rem", fontWeight: 600 }}>
            <AlertTriangle size={16} />
            This certificate has been {isRevoked ? "revoked" : "superseded"} and is no longer valid.
          </p>
          <p style={{ margin: "0.35rem 0 0", fontSize: "0.85rem" }}>
            {isRevoked
              ? "It can still be previewed or printed for your own records, but every copy carries a \"REVOKED\" watermark."
              : "Contact the lab to issue a corrected certificate if one hasn\u2019t already been created."}
          </p>
        </div>
      )}

      {canReprint ? (
        <Link
          href={`/dashboard/certificates/preview/${certificate.id}`}
          className="gl-button"
          style={{ marginTop: "1rem", display: "inline-flex" }}
        >
          <Printer />
          {isRevoked ? "Preview (revoked, watermarked)" : "Preview & reprint"}
        </Link>
      ) : !isSuperseded ? (
        <p className="gl-empty-sub" style={{ marginTop: "1rem" }}>
          This certificate has not been issued yet — it has no certificate number to reprint.
        </p>
      ) : null}

      {canRevoke &&
        (revoking ? (
          <RevokeCertificateDialog
            certificate={certificate}
            onRevoked={(updated) => {
              onUpdated(updated);
              setRevoking(false);
            }}
            onCancel={() => setRevoking(false)}
          />
        ) : (
          <button
            type="button"
            className="gl-button-secondary gl-button-sm"
            style={{
              marginTop: "0.75rem",
              marginLeft: canReprint ? "0.6rem" : 0,
              color: "var(--gl-danger, #c0392b)",
              borderColor: "var(--gl-danger, #c0392b)",
            }}
            onClick={() => setRevoking(true)}
          >
            Revoke
          </button>
        ))}
    </div>
  );
}
