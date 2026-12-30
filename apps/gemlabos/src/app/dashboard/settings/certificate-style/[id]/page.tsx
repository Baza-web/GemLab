"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Check, MessageSquare, Printer } from "lucide-react";
import { ApiError } from "../../../../../lib/api";
import {
  approveLabStyle,
  fetchLabStyleExample,
  requestLabStyleChange,
  stopLabStyle,
  type ExampleKind,
  type StyleExample,
  type StyleVersion,
} from "../../../../../lib/certificateStyleApi";
import { StyleSheets } from "../../../certificates/preview/StylePages";
import "../../../clientEmails.css";
import "../../certificateStyles.css";

const SETTINGS = "/dashboard/settings#certificate-design";

/** Where a laboratory looks at its finished design, with an example stone,
 * and approves it or says what to change. */
export default function CertificateStylePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [sample, setSample] = useState<ExampleKind>("normal");
  const [example, setExample] = useState<(StyleExample & { version: StyleVersion; name: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    fetchLabStyleExample(id, sample)
      .then((next) => current && setExample(next))
      .catch((err) => current && setError(err instanceof ApiError ? err.message : "Could not load the design."));
    return () => {
      current = false;
    };
  }, [id, sample]);

  const decide = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setActionError(null);
      try {
        await action();
        router.push(SETTINGS);
      } catch (err) {
        setActionError(err instanceof ApiError ? err.message : "That did not work. Try again.");
        setBusy(false);
      }
    },
    [router],
  );

  if (error || !example) {
    return (
      <div className="ce">
        <Link href={SETTINGS} className="gl-button-secondary">
          <ArrowLeft aria-hidden />
          Settings
        </Link>
        {error ? (
          <p className="gl-error" role="alert" style={{ marginTop: "1rem" }}>
            {error}
          </p>
        ) : (
          <div className="gl-skeleton" style={{ height: 520, marginTop: "1rem" }} />
        )}
      </div>
    );
  }

  const { version, layout } = example;
  const waiting = version.status === "WAITING_FOR_LAB";
  const pages = layout.pages.length;

  function sendNote(e: React.FormEvent) {
    e.preventDefault();
    if (note.trim().length < 3) {
      setNoteError("Write what should change.");
      return;
    }
    void decide(() => requestLabStyleChange(id, version.revision, note.trim()));
  }

  return (
    <div className="ce">
      <div data-print-hide="true">
        <Link href={SETTINGS} className="gl-button-secondary" style={{ marginBottom: "0.9rem" }}>
          <ArrowLeft aria-hidden />
          Settings
        </Link>
        <h1 className="gl-page-title">{example.name}</h1>
        <p className="gl-page-subtitle">
          {layout.widthMm} × {layout.heightMm} mm, {pages} page{pages === 1 ? "" : "s"} · version {version.version}
        </p>

        <div className="gl-card cs-panel" style={{ marginTop: "1rem" }}>
          {waiting ? (
            <p style={{ marginTop: 0 }}>
              This is your certificate with an example stone. The QR code and signature are added when a real certificate
              is issued. Print a copy and lay it beside your own: everything should sit in the same place.
            </p>
          ) : (
            <p style={{ marginTop: 0 }}>
              This design is in use. If something should change, tell us: this one stays in use until you approve the new
              one.
            </p>
          )}

          {actionError && (
            <p className="gl-error" role="alert">
              {actionError}
            </p>
          )}

          {asking ? (
            <form onSubmit={sendNote} noValidate>
              <div className="gl-field">
                <label htmlFor="cs-note">What should change?</label>
                <textarea
                  id="cs-note"
                  autoFocus
                  value={note}
                  maxLength={2000}
                  placeholder="The weight should be a little lower, and the date in the style 5 March 2026"
                  onChange={(e) => {
                    setNote(e.target.value);
                    setNoteError(null);
                  }}
                  aria-invalid={noteError ? true : undefined}
                  aria-describedby={noteError ? "cs-note-error" : undefined}
                />
                {noteError && (
                  <p id="cs-note-error" className="gl-error" role="alert" style={{ margin: 0 }}>
                    {noteError}
                  </p>
                )}
              </div>
              <div className="ce-actions">
                <button type="submit" className="gl-button" disabled={busy}>
                  {busy ? "Sending…" : "Send"}
                </button>
                <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setAsking(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : confirmStop ? (
            <div role="alertdialog" aria-label="Stop using this design">
              <p>
                Stop using &ldquo;{example.name}&rdquo;? New certificates will no longer print in it. Certificates already
                issued keep it.
              </p>
              <div className="ce-actions">
                <button type="button" className="gl-button" disabled={busy} onClick={() => decide(() => stopLabStyle(id))}>
                  {busy ? "Stopping…" : "Stop using it"}
                </button>
                <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setConfirmStop(false)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <div className="ce-actions">
              {waiting && (
                <button
                  type="button"
                  className="gl-button"
                  disabled={busy}
                  onClick={() => decide(() => approveLabStyle(id, version.revision))}
                >
                  <Check aria-hidden />
                  {busy ? "Saving…" : "Approve this design"}
                </button>
              )}
              <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setAsking(true)}>
                <MessageSquare aria-hidden />
                Ask for a change
              </button>
              <button type="button" className="gl-button-secondary" onClick={() => window.print()}>
                <Printer aria-hidden />
                Print a test copy
              </button>
              {!waiting && (
                <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setConfirmStop(true)}>
                  Stop using it
                </button>
              )}
            </div>
          )}
        </div>

        <div className="cs-switch" role="group" aria-label="Example to show" style={{ marginBottom: "0.9rem" }}>
          <button type="button" aria-pressed={sample === "normal"} onClick={() => setSample("normal")}>
            Ordinary stone
          </button>
          <button type="button" aria-pressed={sample === "long"} onClick={() => setSample("long")}>
            Very long text
          </button>
        </div>
        {layout.problems.length > 0 && (
          <div className="ce-notice" role="status">
            <span>
              With text as long as this, {[...new Set(layout.problems.map((problem) => problem.label))].join(", ")} would
              not fit. Your staff are told before a certificate is issued, so nothing is ever cut off on paper.
            </span>
          </div>
        )}
      </div>

      <StyleSheets
        layout={layout}
        pictures={example.pictures}
        qrValue={null}
        placeholders
        mark="Sample"
        markInPrintOnly
      />
    </div>
  );
}
