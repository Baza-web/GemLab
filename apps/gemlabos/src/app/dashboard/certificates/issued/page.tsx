"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ClipboardCheck, PackageCheck, Search, Send } from "lucide-react";
import {
  ApiError,
  checkIssuedCertificate,
  dispatchIssuedCertificate,
  fetchIssuedCertificates,
  hasPermission,
  reportIssuedCertificateProblem,
} from "../../../../lib/api";
import {
  CERTIFICATE_TYPE_LABELS,
  ISSUED_CERTIFICATE_STAGE_LABELS,
  type IssuedCertificateRow,
  type IssuedCertificateStage,
} from "../../../../lib/types";
import {
  fetchCertificateClients,
  sendClientEmailNow,
  type CertificateClient,
} from "../../../../lib/clientEmailApi";
import { RevokeCertificateDialog } from "../RevokeCertificateDialog";
import { ClientEmailCell, ClientEmailPanel } from "./ClientEmailCell";
import "../../clientEmails.css";

const STAGE_FILTERS: Array<IssuedCertificateStage | "ALL" | "PROBLEM"> = [
  "ALL",
  "ISSUED",
  "PRINTED",
  "CHECKED",
  "DISPATCHED",
  "PROBLEM",
];

function stageBadgeClass(stage: IssuedCertificateStage): string {
  if (stage === "DISPATCHED") return "gl-badge gl-badge-issued";
  if (stage === "CHECKED") return "gl-badge gl-badge-draft";
  return "gl-badge gl-badge-neutral";
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** The row-level inline action form — opened for exactly one row (action,
 * rowId) at a time rather than a modal, since this app has no existing
 * modal/dialog convention to match; a small inline form next to the row
 * it affects is clearer here than inventing one just for this screen. */
type OpenAction = { rowId: string; kind: "check" | "dispatch" | "problem" | "revoke" } | null;

export default function IssuedCertificatesPage() {
  const [rows, setRows] = useState<IssuedCertificateRow[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [stageFilter, setStageFilter] = useState<IssuedCertificateStage | "ALL" | "PROBLEM">("ALL");
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [openAction, setOpenAction] = useState<OpenAction>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // Who each certificate is for, and the e-mails sent about it. Only loaded
  // for people who may see customers; the server checks the same.
  const [clients, setClients] = useState<Record<string, CertificateClient> | null>(null);
  const [emailsOn, setEmailsOn] = useState(false);
  const [emailId, setEmailId] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  const loadClients = useCallback(async (ids: string[]) => {
    if (ids.length === 0 || !hasPermission("customer:read")) return;
    try {
      const res = await fetchCertificateClients(ids);
      setEmailsOn(res.enabled);
      setClients((prev) => ({ ...prev, ...Object.fromEntries(res.certificates.map((c) => [c.certificateId, c])) }));
    } catch {
      // The list itself works without this column.
    }
  }, []);

  // The server sends in the background; look again a moment later so the
  // row says what really happened.
  const refreshClientSoon = useCallback(
    (id: string) => {
      setTimeout(() => void loadClients([id]), 700);
      setTimeout(() => void loadClients([id]), 4000);
    },
    [loadClients],
  );

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetchIssuedCertificates({
      stage: stageFilter === "ALL" ? undefined : stageFilter,
      q: query.trim().length >= 2 ? query.trim() : undefined,
    })
      .then((res) => {
        setRows(res.certificates);
        setTruncated(res.truncated);
        setTotal(res.total);
        void loadClients(res.certificates.map((c) => c.id));
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 403) setForbidden(true);
        else setError(err instanceof ApiError ? err.message : "Failed to load issued certificates");
      })
      .finally(() => setLoading(false));
  }, [stageFilter, query, loadClients]);

  useEffect(() => {
    const handle = setTimeout(load, query ? 300 : 0);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageFilter, query]);

  // Counts are only meaningful for the currently-loaded (possibly capped
  // or search-filtered) page of rows — shown as "of this view", not a
  // claim about every issued certificate in the laboratory.
  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: rows.length, ISSUED: 0, PRINTED: 0, CHECKED: 0, DISPATCHED: 0, PROBLEM: 0 };
    for (const row of rows) {
      c[row.stage] = (c[row.stage] ?? 0) + 1;
      if (row.openProblem) c.PROBLEM += 1;
    }
    return c;
  }, [rows]);

  function openActionForm(rowId: string, kind: OpenAction extends infer T ? (T extends { kind: infer K } ? K : never) : never) {
    setOpenAction({ rowId, kind });
    setNoteDraft("");
  }

  async function submitAction() {
    if (!openAction) return;
    setBusyId(openAction.rowId);
    setError(null);
    try {
      let updated: IssuedCertificateRow;
      if (openAction.kind === "check") {
        updated = await checkIssuedCertificate(openAction.rowId, noteDraft || undefined);
      } else if (openAction.kind === "dispatch") {
        updated = await dispatchIssuedCertificate(openAction.rowId, noteDraft || undefined);
      } else {
        if (noteDraft.trim().length < 3) {
          setError("Describe the problem (at least 3 characters) before submitting.");
          setBusyId(null);
          return;
        }
        updated = await reportIssuedCertificateProblem(openAction.rowId, noteDraft.trim());
      }
      setRows((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (clients) refreshClientSoon(updated.id);
      setOpenAction(null);
      setNoteDraft("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That action failed");
    } finally {
      setBusyId(null);
    }
  }

  async function sendEmail(id: string) {
    setEmailBusy(true);
    setEmailError(null);
    try {
      const res = await sendClientEmailNow(id);
      setClients((prev) => ({ ...prev, ...Object.fromEntries(res.certificates.map((c) => [c.certificateId, c])) }));
      refreshClientSoon(id);
    } catch (err) {
      setEmailError(err instanceof ApiError ? err.message : "The e-mail could not be sent. Try again.");
    } finally {
      setEmailBusy(false);
    }
  }

  const emailRow = rows.find((r) => r.id === emailId);
  const emailInfo = emailId ? clients?.[emailId] : undefined;
  const canSendEmail = emailsOn && hasPermission("certificate:handle");

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Issued Certificates</h1>
          <p className="gl-page-subtitle">
            Issued &rarr; Printed &rarr; Checked &rarr; Dispatched — track every physical certificate until it
            reaches the client.
          </p>
        </div>
      </div>

      {error && <p className="gl-error">{error}</p>}

      {forbidden ? (
        <div className="gl-empty">
          <PackageCheck />
          <p className="gl-empty-title">You don&apos;t have permission to view this</p>
          <p className="gl-empty-sub">Ask a laboratory Owner, Admin or Manager for access.</p>
        </div>
      ) : (
        <>
          {truncated && (
            <p className="gl-page-subtitle" style={{ marginBottom: "0.75rem" }}>
              Showing the newest 200 of {total} issued certificates. Search by certificate number to find an older
              one.
            </p>
          )}
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", alignItems: "center", marginBottom: "1.25rem" }}>
            <div className="gl-tabs">
              {STAGE_FILTERS.map((stage) => (
                <button
                  key={stage}
                  type="button"
                  className={`gl-tab${stageFilter === stage ? " active" : ""}`}
                  onClick={() => setStageFilter(stage)}
                >
                  {stage === "ALL" ? "All" : stage === "PROBLEM" ? "Problems" : ISSUED_CERTIFICATE_STAGE_LABELS[stage]}
                  {counts[stage] ? ` (${counts[stage]})` : ""}
                </button>
              ))}
            </div>
            <div style={{ position: "relative", marginLeft: "auto", minWidth: 240 }}>
              <Search
                style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", width: 15, height: 15, color: "var(--gl-fg-faint)" }}
              />
              <input
                type="text"
                placeholder="Search certificate number…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{
                  width: "100%",
                  padding: "0.55rem 0.75rem 0.55rem 2rem",
                  borderRadius: "var(--gl-radius-sm)",
                  border: "1px solid var(--gl-border)",
                  background: "var(--gl-surface-2)",
                  color: "var(--gl-fg)",
                  fontSize: "0.85rem",
                }}
              />
            </div>
          </div>

          <div className="gl-card">
            {loading ? (
              <div className="gl-skeleton" style={{ height: 220 }} />
            ) : rows.length === 0 ? (
              <div className="gl-empty">
                <PackageCheck />
                <p className="gl-empty-title">No certificates at this stage</p>
                <p className="gl-empty-sub">
                  Every ISSUED certificate shows up here automatically — head to{" "}
                  <Link href="/dashboard/certificates">Issue Certificates</Link> to issue one.
                </p>
              </div>
            ) : (
              <div className="gl-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Certificate #</th>
                      <th>Subject</th>
                      {clients && <th>Client</th>}
                      <th>Type</th>
                      <th>Issued</th>
                      <th>Printed</th>
                      <th>Stage</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <RowGroup
                        key={row.id}
                        row={row}
                        client={clients ? { info: clients[row.id] } : null}
                        onEmail={
                          canSendEmail && clients?.[row.id]
                            ? () => {
                                setEmailError(null);
                                setEmailId(emailId === row.id ? null : row.id);
                              }
                            : undefined
                        }
                        expanded={expandedId === row.id}
                        onToggleExpand={() => setExpandedId(expandedId === row.id ? null : row.id)}
                        onOpenAction={(kind) => openActionForm(row.id, kind)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {emailRow && emailInfo && (
              <ClientEmailPanel
                certificateNumber={emailRow.certificateNumber}
                stage={emailRow.stage}
                info={emailInfo}
                busy={emailBusy}
                error={emailError}
                onSend={() => sendEmail(emailRow.id)}
                onClose={() => setEmailId(null)}
              />
            )}
            {Array.from(new Set([openAction?.rowId, expandedId].filter((id): id is string => Boolean(id)))).map(
              (rowId) => {
                const row = rows.find((r) => r.id === rowId);
                if (!row) return null;
                return (
                  <RowPanel
                    key={rowId}
                    row={row}
                    openAction={openAction?.rowId === rowId ? openAction.kind : null}
                    onCloseAction={() => setOpenAction(null)}
                    noteDraft={openAction?.rowId === rowId ? noteDraft : ""}
                    onNoteDraftChange={setNoteDraft}
                    onSubmitAction={submitAction}
                    busy={busyId === rowId}
                    showHistory={expandedId === rowId}
                    onRevoked={() => {
                      // A revoked certificate is no longer ISSUED, so it
                      // drops out of this list entirely rather than
                      // showing a stale row that can't be acted on.
                      setRows((prev) => prev.filter((r) => r.id !== rowId));
                      setOpenAction(null);
                    }}
                  />
                );
              },
            )}
          </div>
        </>
      )}
    </div>
  );
}

function RowGroup({
  row,
  client,
  onEmail,
  expanded,
  onToggleExpand,
  onOpenAction,
}: {
  row: IssuedCertificateRow;
  /** null = the Client column is not shown. */
  client: { info: CertificateClient | undefined } | null;
  onEmail?: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  onOpenAction: (kind: "check" | "dispatch" | "problem" | "revoke") => void;
}) {
  const hasOpenProblem = Boolean(row.openProblem);
  const canRevoke = hasPermission("certificate:revoke");
  return (
    <tr>
      <td>{row.certificateNumber ?? "—"}</td>
      <td>{row.subjectSummary}</td>
      {client && (
        <td>
          <ClientEmailCell info={client.info} certificateNumber={row.certificateNumber} onOpen={onEmail} />
        </td>
      )}
      <td>{CERTIFICATE_TYPE_LABELS[row.type]}</td>
      <td>{formatDate(row.issuedAt)}</td>
      <td>{row.printCount > 0 ? `${row.printCount}× · ${formatDate(row.lastPrintedAt)}` : "Not printed yet"}</td>
      <td>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.3rem", alignItems: "flex-start" }}>
          <span className={stageBadgeClass(row.stage)}>{ISSUED_CERTIFICATE_STAGE_LABELS[row.stage]}</span>
          {hasOpenProblem && (
            <span className="gl-badge gl-badge-revoked">
              <AlertTriangle />
              Problem
            </span>
          )}
        </div>
      </td>
      {/* The flex layout lives on this inner div, not the <td> itself —
       * setting display:flex directly on a table cell breaks its normal
       * table-cell box model (border/vertical-align), which misaligned
       * this cell against the rest of the row. */}
      <td>
        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
          {row.stage === "PRINTED" && (
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={() => onOpenAction("check")}>
              <ClipboardCheck />
              Check
            </button>
          )}
          {row.stage === "CHECKED" && !hasOpenProblem && (
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={() => onOpenAction("dispatch")}>
              <Send />
              Dispatch
            </button>
          )}
          {row.stage === "CHECKED" && hasOpenProblem && (
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={() => onOpenAction("check")}>
              <ClipboardCheck />
              Re-check
            </button>
          )}
          {row.stage === "ISSUED" && <span style={{ fontSize: "0.78rem", color: "var(--gl-fg-faint)" }}>Print it first</span>}
          {row.stage === "DISPATCHED" && !hasOpenProblem && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", color: "var(--gl-success)", fontSize: "0.8rem" }}>
              <CheckCircle2 style={{ width: 15, height: 15 }} />
              Done
            </span>
          )}
          {row.stage === "DISPATCHED" && hasOpenProblem && (
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={() => onOpenAction("check")}>
              <ClipboardCheck />
              Check
            </button>
          )}
          <button type="button" className="gl-button-secondary gl-button-sm" onClick={() => onOpenAction("problem")}>
            <AlertTriangle />
            Problem
          </button>
          {canRevoke && (
            <button
              type="button"
              className="gl-button-secondary gl-button-sm"
              style={{ color: "var(--gl-danger, #c0392b)", borderColor: "var(--gl-danger, #c0392b)" }}
              onClick={() => onOpenAction("revoke")}
            >
              Revoke
            </button>
          )}
          {row.handlingEvents.length > 0 && (
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={onToggleExpand}>
              {expanded ? "Hide history" : "History"}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * The action form / history panel for one row — deliberately rendered
 * BELOW the table, not as a colSpan row inside it: a colSpan cell is as
 * wide as the whole (horizontally-scrollable) table, so a form living
 * inside one needs its own sticky/width-cap hacks to stay reachable on a
 * narrow screen without horizontal scrolling. A normal block below the
 * table sidesteps that entirely and is simpler.
 */
function RowPanel({
  row,
  openAction,
  onCloseAction,
  noteDraft,
  onNoteDraftChange,
  onSubmitAction,
  busy,
  showHistory,
  onRevoked,
}: {
  row: IssuedCertificateRow;
  openAction: "check" | "dispatch" | "problem" | "revoke" | null;
  onCloseAction: () => void;
  noteDraft: string;
  onNoteDraftChange: (v: string) => void;
  onSubmitAction: () => void;
  busy: boolean;
  showHistory: boolean;
  onRevoked: () => void;
}) {
  if (openAction === "revoke") {
    return <RevokeCertificateDialog certificate={row} onRevoked={onRevoked} onCancel={onCloseAction} />;
  }
  return (
    <div className="gl-card" style={{ marginTop: "0.75rem" }}>
      <p style={{ fontSize: "0.78rem", color: "var(--gl-fg-muted)", marginBottom: "0.5rem", fontWeight: 600 }}>
        {row.certificateNumber ?? "This certificate"}
      </p>
      {row.openProblem && (
        <p
          style={{
            fontSize: "0.8rem",
            color: "var(--gl-danger)",
            marginBottom: "0.75rem",
            display: "flex",
            alignItems: "flex-start",
            gap: "0.4rem",
          }}
        >
          <AlertTriangle style={{ width: 15, height: 15, flexShrink: 0, marginTop: 2 }} />
          Open problem: &quot;{row.openProblem.note}&quot; — check it again to close it.
        </p>
      )}
      {openAction && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "flex-start" }}>
          <textarea
            autoFocus
            placeholder={
              openAction === "problem"
                ? "Describe the problem (required)…"
                : "Optional note (e.g. a courier tracking number)…"
            }
            value={noteDraft}
            onChange={(e) => onNoteDraftChange(e.target.value)}
            rows={2}
            style={{
              flex: "1 1 220px",
              padding: "0.5rem 0.65rem",
              borderRadius: "var(--gl-radius-sm)",
              border: "1px solid var(--gl-border)",
              background: "var(--gl-surface)",
              color: "var(--gl-fg)",
              fontSize: "0.85rem",
              resize: "vertical",
            }}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            <button type="button" className="gl-button gl-button-sm" disabled={busy} onClick={onSubmitAction}>
              {busy
                ? "Saving…"
                : openAction === "check"
                  ? "Confirm checked"
                  : openAction === "dispatch"
                    ? "Confirm dispatched"
                    : "Submit report"}
            </button>
            <button type="button" className="gl-button-secondary gl-button-sm" onClick={onCloseAction}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {showHistory && (
        <ul
          style={{
            margin: openAction ? "0.75rem 0 0" : 0,
            paddingLeft: "1.1rem",
            fontSize: "0.82rem",
            color: "var(--gl-fg-muted)",
          }}
        >
          {row.handlingEvents.length === 0 && <li>No handling events yet.</li>}
          {row.handlingEvents.map((event) => (
            <li key={event.id} style={{ marginBottom: "0.3rem" }}>
              <strong>
                {event.type === "PROBLEM_REPORTED" ? "Problem reported" : event.type === "CHECKED" ? "Checked" : "Dispatched"}
              </strong>{" "}
              — {new Date(event.createdAt).toLocaleString()}
              {event.user ? ` by ${event.user.fullName}` : ""}
              {event.note ? `: "${event.note}"` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
