"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import {
  ApiError,
  currentPermissions,
  fetchPartnerCredentials,
  issuePartnerCredential,
  revokePartnerCredential,
} from "../../../lib/api";
import type { IssuedPartnerCredential, PartnerCredential, PartnerScope } from "../../../lib/types";
import "../partner-pages.css";

/** The scope catalogue, in the order the API stores it
 * (docs/partner-api.md "Scopes"). */
const SCOPES: { value: PartnerScope; title: string; description: string }[] = [
  {
    value: "partner:ping",
    title: "Connection check",
    description: "Lets the system confirm its key works and see which laboratory it belongs to.",
  },
  {
    value: "partner:certificates:read",
    title: "Look up certificates",
    description: "Read issued certificates by number and check whether they are still valid.",
  },
  {
    value: "partner:submissions:write",
    title: "Send certification requests",
    description: "Create requests for items it is sending to the laboratory, and cancel them before they arrive.",
  },
  {
    value: "partner:submissions:read",
    title: "Follow its requests",
    description: "See whether a request was received, certified or rejected, and the resulting certificate numbers.",
  },
];

const ALL_SCOPES = SCOPES.map((scope) => scope.value);

function scopeTitle(value: string): string {
  return SCOPES.find((scope) => scope.value === value)?.title ?? value;
}

function formatDateTime(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

type LoadState = "loading" | "ready" | "forbidden" | "error";

export default function PartnerAccessPage() {
  const [credentials, setCredentials] = useState<PartnerCredential[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canIssue, setCanIssue] = useState(false);

  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<PartnerScope[]>(ALL_SCOPES);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The raw key lives only here, in memory, until the user dismisses it.
  const [issued, setIssued] = useState<IssuedPartnerCredential | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const keyPanelRef = useRef<HTMLDivElement>(null);

  const [revokeTarget, setRevokeTarget] = useState<PartnerCredential | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const revokeDialogRef = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadState("loading");
    setLoadError(null);
    try {
      setCredentials(await fetchPartnerCredentials());
      setLoadState("ready");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setLoadState("forbidden");
      } else {
        setLoadError(err instanceof ApiError ? err.message : "Could not reach the server.");
        setLoadState("error");
      }
    }
  }, []);

  useEffect(() => {
    setCanIssue(currentPermissions().includes("partnerCredential:create"));
    void load();
  }, [load]);

  useEffect(() => {
    if (issued) keyPanelRef.current?.focus();
  }, [issued]);

  useEffect(() => {
    const dialog = revokeDialogRef.current;
    if (!dialog) return;
    if (revokeTarget && !dialog.open) dialog.showModal();
    if (!revokeTarget && dialog.open) dialog.close();
  }, [revokeTarget]);

  function toggleScope(value: PartnerScope) {
    setScopes((current) => (current.includes(value) ? current.filter((s) => s !== value) : [...current, value]));
  }

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setNotice(null);
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setFormError("Give the key a name of at least 2 characters, such as the system that will use it.");
      return;
    }
    if (scopes.length === 0) {
      setFormError("Choose at least one thing this key is allowed to do.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await issuePartnerCredential({
        name: trimmed,
        scopes: ALL_SCOPES.filter((scope) => scopes.includes(scope)),
      });
      setIssued(created);
      setCopyState("idle");
      setName("");
      setScopes(ALL_SCOPES);
      await load();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Could not issue the key. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.rawKey);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  async function handleRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    setRevokeError(null);
    try {
      await revokePartnerCredential(revokeTarget.id);
      setNotice(`"${revokeTarget.name}" was revoked. Requests using that key are now refused.`);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      setRevokeError(err instanceof ApiError ? err.message : "Could not revoke the key. Try again.");
    } finally {
      setRevoking(false);
    }
  }

  if (loadState === "forbidden") {
    return (
      <div className="pp-page">
        <div className="gl-page-header pp-header">
          <div>
            <h1 className="gl-page-title">Partner access</h1>
          </div>
        </div>
        <div className="pp-banner pp-banner-warning" role="alert">
          <ShieldAlert aria-hidden="true" />
          <div className="pp-banner-body">
            <p>
              <strong>You don&rsquo;t have access to partner keys.</strong> Only a laboratory owner or administrator can
              see and issue them. Ask one of them if another system needs to be connected.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pp-page">
      <div className="gl-page-header pp-header">
        <div>
          <h1 className="gl-page-title">Partner access</h1>
          <p className="gl-page-subtitle pp-lede">
            Keys that let another system &mdash; such as a jeweller&rsquo;s ERP &mdash; look up your certificates and
            send you certification requests. Each key only sees this laboratory&rsquo;s data.
          </p>
        </div>
      </div>

      <div className="pp-stack">
        {issued && (
          <div className="pp-key-panel" ref={keyPanelRef} tabIndex={-1} role="region" aria-labelledby="pp-key-heading">
            <h2 className="pp-key-title" id="pp-key-heading">
              <KeyRound aria-hidden="true" />
              Key for &ldquo;{issued.name}&rdquo;
            </h2>
            <div className="pp-banner pp-banner-warning">
              <AlertTriangle aria-hidden="true" />
              <div className="pp-banner-body">
                <p>
                  <strong>Copy this key now. You won&rsquo;t see it again.</strong> The laboratory keeps only a
                  fingerprint of it, so nobody can show it to you later. If it is lost, revoke it and issue a new one.
                </p>
              </div>
            </div>
            <code className="pp-key-value pp-mono" data-testid="raw-key">
              {issued.rawKey}
            </code>
            <div className="pp-actions">
              <button type="button" className="gl-button pp-touch" onClick={handleCopy}>
                {copyState === "copied" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copyState === "copied" ? "Copied" : "Copy key"}
              </button>
              <button
                type="button"
                className="gl-button-secondary pp-touch"
                onClick={() => {
                  setIssued(null);
                  setCopyState("idle");
                }}
              >
                I&rsquo;ve stored it &mdash; hide the key
              </button>
            </div>
            <p className="pp-hint" role="status" aria-live="polite" style={{ margin: "0.6rem 0 0" }}>
              {copyState === "copied" && "Key copied to the clipboard. Paste it into the other system's settings."}
              {copyState === "failed" &&
                "Your browser blocked copying. Select the key above and copy it by hand before leaving this page."}
            </p>
          </div>
        )}

        {notice && (
          <div className="pp-banner pp-banner-success" role="status">
            <CheckCircle2 aria-hidden="true" />
            <div className="pp-banner-body">
              <p>{notice}</p>
            </div>
          </div>
        )}

        {canIssue && (
          <section className="gl-card" aria-labelledby="pp-issue-heading">
            <h2 className="gl-card-title" id="pp-issue-heading">
              <Plus aria-hidden="true" />
              Issue a key
            </h2>
            <form onSubmit={handleIssue} noValidate>
              <div className="gl-field">
                <label htmlFor="pp-key-name">
                  Name <span className="pp-required" aria-hidden="true">*</span>
                </label>
                <input
                  id="pp-key-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  required
                  autoComplete="off"
                  placeholder="e.g. Baza Boutique ERP"
                  aria-describedby="pp-key-name-hint"
                />
                <span className="pp-hint" id="pp-key-name-hint">
                  The system that will use this key. Staff see this name next to every request it sends.
                </span>
              </div>

              <fieldset className="pp-fieldset">
                <legend>What this key may do</legend>
                <p className="pp-hint" style={{ margin: "0 0 0.6rem" }}>
                  All four are selected by default. Untick anything the other system doesn&rsquo;t need.
                </p>
                {SCOPES.map((scope) => (
                  <label className="pp-check" key={scope.value}>
                    <input
                      type="checkbox"
                      checked={scopes.includes(scope.value)}
                      onChange={() => toggleScope(scope.value)}
                    />
                    <span className="pp-check-text">
                      <span className="pp-check-title">{scope.title}</span>
                      <span className="pp-check-desc">
                        {scope.description} <span className="pp-mono">({scope.value})</span>
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>

              {formError && (
                <p className="pp-field-error" role="alert">
                  {formError}
                </p>
              )}

              <button type="submit" className="gl-button pp-touch" disabled={submitting}>
                <KeyRound aria-hidden="true" />
                {submitting ? "Issuing…" : "Issue key"}
              </button>
            </form>
          </section>
        )}

        <section className="gl-card" aria-labelledby="pp-keys-heading">
          <div className="gl-page-header pp-header" style={{ marginBottom: "1rem" }}>
            <h2 className="gl-card-title" id="pp-keys-heading" style={{ margin: 0 }}>
              <ShieldCheck aria-hidden="true" />
              Keys
            </h2>
            <button
              type="button"
              className="gl-button-secondary pp-touch"
              onClick={() => void load()}
              disabled={loadState === "loading"}
            >
              <RefreshCw aria-hidden="true" />
              Refresh
            </button>
          </div>

          {loadState === "loading" && (
            <div className="pp-skeleton-rows" aria-busy="true" aria-label="Loading keys">
              {[0, 1, 2].map((i) => (
                <div key={i} className="gl-skeleton" style={{ height: 52 }} />
              ))}
            </div>
          )}

          {loadState === "error" && (
            <div className="pp-banner pp-banner-error" role="alert">
              <AlertTriangle aria-hidden="true" />
              <div className="pp-banner-body">
                <p>
                  <strong>The keys could not be loaded.</strong> {loadError}
                </p>
                <div className="pp-actions">
                  <button type="button" className="gl-button-secondary pp-touch" onClick={() => void load()}>
                    <RefreshCw aria-hidden="true" />
                    Try again
                  </button>
                </div>
              </div>
            </div>
          )}

          {loadState === "ready" && credentials.length === 0 && (
            <div className="gl-empty">
              <KeyRound aria-hidden="true" />
              <p>
                <strong>No keys yet.</strong>
              </p>
              <p>
                {canIssue
                  ? "Issue one above to connect another system to this laboratory."
                  : "A laboratory owner or administrator can issue one."}
              </p>
            </div>
          )}

          {loadState === "ready" && credentials.length > 0 && (
            <div className="gl-table-wrap pp-table-wrap">
              <table className="pp-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Status</th>
                    <th scope="col">Allowed to</th>
                    <th scope="col">Last used</th>
                    <th scope="col">
                      <span className="pp-muted" style={{ fontSize: "inherit" }}>
                        Action
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {credentials.map((credential) => {
                    const revoked = credential.revokedAt !== null;
                    return (
                      <tr key={credential.id}>
                        <td>
                          <div className="pp-primary">{credential.name}</div>
                          <div className="pp-secondary">
                            Starts with <span className="pp-mono">{credential.keyPrefix}&hellip;</span>
                          </div>
                          <div className="pp-secondary">Issued {formatDateTime(credential.createdAt)}</div>
                        </td>
                        <td data-label="Status">
                          {revoked ? (
                            <span className="pp-status pp-status-revoked">
                              <Ban aria-hidden="true" />
                              Revoked
                            </span>
                          ) : (
                            <span className="pp-status pp-status-active">
                              <CheckCircle2 aria-hidden="true" />
                              Active
                            </span>
                          )}
                          {revoked && <div className="pp-secondary">{formatDateTime(credential.revokedAt)}</div>}
                        </td>
                        <td data-label="Allowed to">
                          <ul className="pp-scope-list">
                            {credential.scopes.map((scope) => (
                              <li key={scope} title={scope}>
                                {scopeTitle(scope)}
                              </li>
                            ))}
                          </ul>
                        </td>
                        <td data-label="Last used">{formatDateTime(credential.lastUsedAt)}</td>
                        <td>
                          {!revoked && canIssue ? (
                            <div className="pp-actions">
                              <button
                                type="button"
                                className="gl-button-secondary pp-touch pp-danger"
                                onClick={() => {
                                  setRevokeError(null);
                                  setRevokeTarget(credential);
                                }}
                                aria-label={`Revoke the key "${credential.name}"`}
                              >
                                <Ban aria-hidden="true" />
                                Revoke
                              </button>
                            </div>
                          ) : (
                            <span className="pp-muted">{revoked ? "No longer usable" : "View only"}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <dialog
        ref={revokeDialogRef}
        className="pp-dialog pp-page"
        aria-labelledby="pp-revoke-title"
        onClose={() => setRevokeTarget(null)}
      >
        {revokeTarget && (
          <div className="pp-dialog-form">
            <div className="pp-dialog-head">
              <h2 className="pp-dialog-title" id="pp-revoke-title">
                Revoke &ldquo;{revokeTarget.name}&rdquo;?
              </h2>
              <p className="pp-dialog-sub">
                Key starting <span className="pp-mono">{revokeTarget.keyPrefix}&hellip;</span>
              </p>
            </div>
            <div className="pp-dialog-body">
              <p style={{ margin: 0, lineHeight: 1.55 }}>
                The system using this key will be refused straight away, and this cannot be undone. Requests it has
                already sent stay in your queue. To reconnect it later you will need to issue a new key.
              </p>
              {revokeError && (
                <p className="pp-field-error" role="alert">
                  {revokeError}
                </p>
              )}
            </div>
            <div className="pp-dialog-foot">
              <button
                type="button"
                className="gl-button-secondary pp-touch"
                onClick={() => setRevokeTarget(null)}
                disabled={revoking}
                autoFocus
              >
                Keep the key
              </button>
              <button
                type="button"
                className="gl-button-secondary pp-touch pp-danger"
                onClick={handleRevoke}
                disabled={revoking}
              >
                <Ban aria-hidden="true" />
                {revoking ? "Revoking…" : "Revoke key"}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
