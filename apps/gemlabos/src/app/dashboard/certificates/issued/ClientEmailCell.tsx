"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, Mail, MinusCircle } from "lucide-react";
import type { CertificateClient, ClientEmailRecord } from "../../../../lib/clientEmailApi";
import type { IssuedCertificateStage } from "../../../../lib/types";

function day(value: string | null): string {
  return value ? new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "";
}

function describe(email: ClientEmailRecord): { text: string; tone: string; Icon: typeof Mail } {
  switch (email.status) {
    case "SENT":
      return { text: `E-mailed ${day(email.sentAt)}`, tone: "ce-state-sent", Icon: CheckCircle2 };
    case "FAILED":
      return { text: "E-mail not sent", tone: "ce-state-failed", Icon: AlertTriangle };
    case "SKIPPED":
      return { text: "E-mail held back", tone: "", Icon: MinusCircle };
    default:
      return email.lastError
        ? { text: "E-mail delayed, trying again", tone: "", Icon: Clock }
        : { text: "E-mail on its way", tone: "", Icon: Clock };
  }
}

/** The client of one certificate, and what happened to the latest e-mail. */
export function ClientEmailCell({
  info,
  certificateNumber,
  onOpen,
}: {
  info: CertificateClient | undefined;
  certificateNumber: string | null;
  /** Left out when e-mails are off or this person may not send them. */
  onOpen?: () => void;
}) {
  if (!info) return <span className="ce-hint">—</span>;
  const latest = info.emails[0];
  const state = latest && describe(latest);
  return (
    <div className="ce-client">
      <div>{info.client?.name ?? <span className="ce-hint">No client recorded</span>}</div>
      {state && (
        <div className={`ce-state ${state.tone}`}>
          <state.Icon aria-hidden />
          {state.text}
        </div>
      )}
      {onOpen && (
        <button
          type="button"
          className="gl-button-secondary gl-button-sm"
          style={{ marginTop: "0.4rem" }}
          aria-label={`E-mail about ${certificateNumber ?? "this certificate"}`}
          onClick={onOpen}
        >
          <Mail aria-hidden />
          E-mail
        </button>
      )}
    </div>
  );
}

const KIND_LABELS = { READY: "Certificate ready", DISPATCHED: "Dispatched" } as const;

/** Opened under the table: who gets it, what went out before, and Send. */
export function ClientEmailPanel({
  certificateNumber,
  stage,
  info,
  busy,
  error,
  onSend,
  onClose,
}: {
  certificateNumber: string | null;
  stage: IssuedCertificateStage;
  info: CertificateClient;
  busy: boolean;
  error: string | null;
  onSend: () => void;
  onClose: () => void;
}) {
  const before = info.emails.some((e) => e.status === "SENT");
  return (
    <div className="gl-card ce" style={{ marginTop: "0.75rem" }}>
      <h2 className="gl-card-title">
        <Mail aria-hidden />
        E-mail about {certificateNumber ?? "this certificate"}
      </h2>
      {info.blocked ? (
        <div className="ce-notice ce-notice-warn">
          <AlertTriangle aria-hidden />
          <span>
            Cannot be sent. {info.blocked}{" "}
            {!info.client && info.sampleNumber && (
              <>
                Add it under <Link href="/dashboard/samples">Samples</Link>, at {info.sampleNumber}.
              </>
            )}
          </span>
        </div>
      ) : (
        <p style={{ margin: "0 0 1rem", overflowWrap: "anywhere" }}>
          Tell <strong>{info.client?.name}</strong> ({info.client?.email}) that this certificate{" "}
          {stage === "DISPATCHED" ? "has left the laboratory" : "is ready"}, with the link to check it online.
        </p>
      )}
      {!info.blocked && (stage === "ISSUED" || stage === "PRINTED") && (
        <div className="ce-notice ce-notice-warn">
          <AlertTriangle aria-hidden />
          <span>This certificate has not been checked yet. Send only if the client may already come for it.</span>
        </div>
      )}
      {error && (
        <p className="gl-error" role="alert">
          {error}
        </p>
      )}
      <div className="ce-actions">
        {!info.blocked && (
          <button type="button" className="gl-button" disabled={busy} onClick={onSend}>
            {busy ? "Sending…" : before ? "Send again" : "Send e-mail"}
          </button>
        )}
        <button type="button" className="gl-button-secondary" onClick={onClose}>
          Close
        </button>
      </div>
      {info.emails.length > 0 && (
        <ul className="ce-log">
          {info.emails.map((email) => (
            <li key={email.id}>
              {KIND_LABELS[email.kind]}: {describe(email).text}
              {email.toEmail ? ` to ${email.toEmail}` : ""}
              {email.lastError ? `. ${email.lastError}` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
