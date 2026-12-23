"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { ApiError, revokeCertificate } from "../../../lib/api";
import {
  CERTIFICATE_REVOCATION_REASON_LABELS,
  type Certificate,
  type CertificateRevocationReasonCategory,
} from "../../../lib/types";

const REASON_CATEGORIES = Object.keys(CERTIFICATE_REVOCATION_REASON_LABELS) as CertificateRevocationReasonCategory[];

/**
 * Shared revoke confirmation — used from both the Issued Certificates
 * list and Find & Reprint. Final and irreversible (CertificateService.
 * revoke), Owner/Admin only — the server 403s anyone else regardless of
 * whether this is shown, but the caller should still gate rendering it
 * behind `hasPermission("certificate:revoke")` so staff who can't use it
 * don't see a button that only ever fails.
 *
 * Deliberately an inline panel, not a modal dialog: this app has no
 * existing modal convention to match (see the Issued Certificates
 * RowPanel), and a destructive action gets the SAME on-page confirm
 * pattern as everything else here, just with the extra typed-number
 * safety check the spec calls for.
 */
export function RevokeCertificateDialog({
  certificate,
  onRevoked,
  onCancel,
}: {
  certificate: Pick<Certificate, "id" | "certificateNumber">;
  onRevoked: (updated: Certificate) => void;
  onCancel: () => void;
}) {
  const [reasonCategory, setReasonCategory] = useState<CertificateRevocationReasonCategory>("ISSUED_IN_ERROR");
  const [reason, setReason] = useState("");
  const [typedNumber, setTypedNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const certificateNumber = certificate.certificateNumber ?? "";
  const numberMatches = typedNumber.trim() === certificateNumber && certificateNumber.length > 0;
  const reasonValid = reason.trim().length >= 10;
  const canSubmit = numberMatches && reasonValid && !busy;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await revokeCertificate(certificate.id, reasonCategory, reason.trim());
      onRevoked(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setError("Only a laboratory Owner or Admin can revoke a certificate.");
      } else {
        setError(err instanceof ApiError ? err.message : "Could not revoke this certificate. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="gl-card"
      style={{ marginTop: "0.75rem", border: "1px solid var(--gl-danger, #c0392b)" }}
    >
      <p
        style={{
          margin: "0 0 0.75rem",
          display: "flex",
          alignItems: "flex-start",
          gap: "0.4rem",
          fontWeight: 600,
          color: "var(--gl-danger, #c0392b)",
        }}
      >
        <AlertTriangle style={{ width: 16, height: 16, flexShrink: 0, marginTop: 2 }} />
        Revoke {certificateNumber || "this certificate"} — this cannot be undone
      </p>
      <p style={{ margin: "0 0 0.85rem", fontSize: "0.85rem", color: "var(--gl-fg-muted)" }}>
        The certificate number and QR code are never reused. Its public verification page will say it was
        withdrawn by the laboratory; anyone checking it will no longer see the certificate&rsquo;s details. A
        reprint will carry a &ldquo;REVOKED&rdquo; watermark.
      </p>

      <div className="gl-field">
        <label htmlFor="revoke-reason-category">Reason category</label>
        <select
          id="revoke-reason-category"
          value={reasonCategory}
          onChange={(e) => setReasonCategory(e.target.value as CertificateRevocationReasonCategory)}
        >
          {REASON_CATEGORIES.map((key) => (
            <option key={key} value={key}>
              {CERTIFICATE_REVOCATION_REASON_LABELS[key]}
            </option>
          ))}
        </select>
      </div>

      <div className="gl-field" style={{ marginTop: "0.6rem" }}>
        <label htmlFor="revoke-reason">Reason (kept on the audit record, never shown publicly)</label>
        <textarea
          id="revoke-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="At least 10 characters — what happened and why this certificate must be revoked"
          maxLength={500}
          style={{
            width: "100%",
            padding: "0.5rem 0.65rem",
            borderRadius: "var(--gl-radius-sm)",
            border: "1px solid var(--gl-border)",
            background: "var(--gl-surface)",
            color: "var(--gl-fg)",
            fontSize: "0.85rem",
            resize: "vertical",
          }}
        />
      </div>

      <div className="gl-field" style={{ marginTop: "0.6rem" }}>
        <label htmlFor="revoke-confirm-number">
          Type the certificate number (<strong>{certificateNumber || "—"}</strong>) to confirm
        </label>
        <input
          id="revoke-confirm-number"
          type="text"
          autoComplete="off"
          value={typedNumber}
          onChange={(e) => setTypedNumber(e.target.value)}
        />
      </div>

      {error && (
        <p className="gl-error" style={{ marginTop: "0.6rem" }}>
          {error}
        </p>
      )}

      <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.85rem" }}>
        <button
          type="button"
          className="gl-button gl-button-sm"
          style={{ background: "var(--gl-danger, #c0392b)", borderColor: "var(--gl-danger, #c0392b)" }}
          disabled={!canSubmit}
          onClick={submit}
        >
          {busy ? "Revoking…" : "Revoke certificate"}
        </button>
        <button type="button" className="gl-button-secondary gl-button-sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}
