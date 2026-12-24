"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, Info, Mail, Send } from "lucide-react";
import { ApiError } from "../../../lib/api";
import {
  fetchClientEmailPreview,
  fetchClientEmailSettings,
  saveClientEmailSettings,
  sendClientEmailTest,
  type ClientEmailSettings,
  type ClientEmailSettingsResponse,
} from "../../../lib/clientEmailApi";
import "../clientEmails.css";

type Notice = { tone: "ok" | "bad"; text: string } | null;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

export function ClientEmailSettingsCard() {
  const [info, setInfo] = useState<ClientEmailSettingsResponse | null>(null);
  const [form, setForm] = useState<ClientEmailSettings | null>(null);
  const [problem, setProblem] = useState<"forbidden" | string | null>(null);
  const [busy, setBusy] = useState<"save" | "test" | "preview" | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);

  useEffect(() => {
    fetchClientEmailSettings()
      .then((res) => {
        setInfo(res);
        setForm(res.settings);
      })
      .catch((err) =>
        setProblem(err instanceof ApiError && err.status === 403 ? "forbidden" : messageOf(err, "Could not load this setting.")),
      );
  }, []);

  function change(part: Partial<ClientEmailSettings>) {
    setForm((prev) => (prev ? { ...prev, ...part } : prev));
    setNotice(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    if (form.enabled && !form.replyToEmail?.trim()) {
      setReplyError("Enter the address that should receive your clients' replies.");
      document.getElementById("ce-reply")?.focus();
      return;
    }
    setBusy("save");
    setNotice(null);
    try {
      const res = await saveClientEmailSettings({ ...form, replyToEmail: form.replyToEmail?.trim() || null });
      setInfo(res);
      setForm(res.settings);
      setNotice({
        tone: "ok",
        text: res.settings.enabled
          ? "Saved. Certificates finished from now on are e-mailed to your clients; earlier ones are not."
          : "Saved. Clients are not e-mailed.",
      });
    } catch (err) {
      setNotice({ tone: "bad", text: messageOf(err, "Could not save. Try again.") });
    } finally {
      setBusy(null);
    }
  }

  async function togglePreview() {
    if (preview) {
      setPreview(null);
      return;
    }
    setBusy("preview");
    try {
      setPreview(await fetchClientEmailPreview("READY"));
    } catch (err) {
      setNotice({ tone: "bad", text: messageOf(err, "Could not load the example.") });
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    setNotice(null);
    try {
      const { sentTo } = await sendClientEmailTest();
      setNotice({ tone: "ok", text: `Test sent to ${sentTo}. If it does not arrive within a few minutes, look in spam.` });
    } catch (err) {
      setNotice({ tone: "bad", text: messageOf(err, "The test could not be sent.") });
    } finally {
      setBusy(null);
    }
  }

  const changed = info && form && JSON.stringify(info.settings) !== JSON.stringify(form);
  const reach = info && form ? info.reach[form.audience] : 0;

  return (
    <section className="gl-card ce" style={{ marginTop: "1.25rem" }} aria-labelledby="ce-title">
      <h2 className="gl-card-title" id="ce-title">
        <Mail aria-hidden />
        E-mails to your clients
      </h2>
      <p className="ce-intro">
        Tell a client by e-mail when their certificate is ready. The e-mail carries your laboratory&apos;s name, the
        certificate number and the link to check it online. It never contains prices or your internal notes.
      </p>

      {problem === "forbidden" ? (
        <div className="gl-empty">
          <Mail />
          <p className="gl-empty-title">You don&apos;t have permission to manage this</p>
          <p className="gl-empty-sub">Ask a laboratory Owner or Admin.</p>
        </div>
      ) : problem ? (
        <p className="gl-error" role="alert">
          {problem}
        </p>
      ) : !info || !form ? (
        <div className="gl-skeleton" style={{ height: 260 }} />
      ) : (
        <form onSubmit={save} noValidate>
          {!info.configured && (
            <div className="ce-notice ce-notice-warn">
              <AlertTriangle aria-hidden />
              <span>
                E-mail is not set up on this server yet, so this cannot be switched on. Whoever runs the server can do it
                in a few minutes (DEPLOY.md, &quot;Turning on e-mails to clients&quot;).
              </span>
            </div>
          )}
          {info.lastDays.failed > 0 && (
            <div className="ce-notice ce-notice-bad">
              <AlertTriangle aria-hidden />
              <span>
                {info.lastDays.failed} e-mail{info.lastDays.failed === 1 ? "" : "s"} could not be sent in the last{" "}
                {info.lastDays.days} days. Open Issued Certificates to see which, and why.
              </span>
            </div>
          )}

          <fieldset className="ce-group">
            <legend>Send e-mails to clients</legend>
            <label className="ce-choice">
              <input
                type="checkbox"
                checked={form.enabled}
                disabled={!info.configured && !form.enabled}
                onChange={(e) => change({ enabled: e.target.checked })}
              />
              <span>
                <strong>Switched on</strong>
                <span className="ce-hint">
                  Sent automatically, {info.waitMinutes > 0 ? `about ${info.waitMinutes} minutes` : "right"} after the
                  step chosen below. Several stones for one client
                  go in one e-mail.
                </span>
              </span>
            </label>
          </fieldset>

          <fieldset className="ce-group">
            <legend>Who receives them</legend>
            {(
              [
                ["TRADE", "Trade clients only", "Dealers, jewellers, manufacturers, retailers and companies."],
                ["ALL", "Every client", "Private individuals too."],
              ] as const
            ).map(([value, label, hint]) => (
              <label className="ce-choice" key={value}>
                <input
                  type="radio"
                  name="ce-audience"
                  checked={form.audience === value}
                  onChange={() => change({ audience: value })}
                />
                <span>
                  <strong>{label}</strong>
                  <span className="ce-hint">{hint}</span>
                </span>
              </label>
            ))}
            <span className="ce-hint" style={{ marginTop: "0.6rem" }} aria-live="polite">
              {reach} of your {info.reach.clients} client{info.reach.clients === 1 ? "" : "s"} would receive them today.
              {reach < info.reach.clients && " For the others, add an e-mail address or set the client type under Customers."}
            </span>
          </fieldset>

          <fieldset className="ce-group">
            <legend>When</legend>
            {(
              [
                [
                  "CHECKED",
                  "After the certificate is printed and checked",
                  "Recommended: a mistake found while checking never reaches the client.",
                ],
                ["ISSUED", "As soon as it is issued", "For laboratories that do not use the Check step."],
              ] as const
            ).map(([value, label, hint]) => (
              <label className="ce-choice" key={value}>
                <input
                  type="radio"
                  name="ce-when"
                  checked={form.readyTrigger === value}
                  onChange={() => change({ readyTrigger: value })}
                />
                <span>
                  <strong>{label}</strong>
                  <span className="ce-hint">{hint}</span>
                </span>
              </label>
            ))}
            <label className="ce-choice" style={{ marginTop: "0.5rem" }}>
              <input
                type="checkbox"
                checked={form.sendOnDispatch}
                onChange={(e) => change({ sendOnDispatch: e.target.checked })}
              />
              <span>
                <strong>Also when it is dispatched</strong>
                <span className="ce-hint">A second e-mail: &quot;Your certificate has left the laboratory&quot;.</span>
              </span>
            </label>
          </fieldset>

          <div className="gl-field" style={{ maxWidth: 420 }}>
            <label htmlFor="ce-reply">Replies go to</label>
            <input
              id="ce-reply"
              type="email"
              autoComplete="email"
              value={form.replyToEmail ?? ""}
              aria-invalid={Boolean(replyError)}
              aria-describedby="ce-reply-hint"
              onChange={(e) => {
                setReplyError(null);
                change({ replyToEmail: e.target.value });
              }}
            />
            {replyError && (
              <p className="gl-error" role="alert" style={{ margin: 0 }}>
                {replyError}
              </p>
            )}
            <span id="ce-reply-hint" className="ce-hint">
              Your laboratory&apos;s own address. When a client presses Reply, it arrives here.
              {info.fromAddress && ` The e-mails themselves are sent from ${info.fromAddress}.`}
            </span>
          </div>

          <div className="ce-actions">
            <button type="submit" className="gl-button" disabled={busy !== null || !changed}>
              {busy === "save" ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="gl-button-secondary"
              disabled={busy !== null}
              onClick={togglePreview}
              aria-expanded={Boolean(preview)}
            >
              <Eye aria-hidden />
              {preview ? "Hide example" : "See an example"}
            </button>
            {info.configured && (
              <button type="button" className="gl-button-secondary" disabled={busy !== null} onClick={test}>
                <Send aria-hidden />
                {busy === "test" ? "Sending…" : "Send me a test"}
              </button>
            )}
          </div>

          <div aria-live="polite">
            {notice && (
              <div className={`ce-notice ce-notice-${notice.tone}`} style={{ margin: "1rem 0 0" }}>
                {notice.tone === "ok" ? <CheckCircle2 aria-hidden /> : <AlertTriangle aria-hidden />}
                <span>{notice.text}</span>
              </div>
            )}
          </div>

          {preview && (
            <div className="ce-preview">
              <div className="ce-preview-head">
                <strong>Subject:</strong> {preview.subject}
              </div>
              {/* No scripts, no navigation: it is only there to be looked at. */}
              <iframe title="Example of the e-mail a client receives" sandbox="" srcDoc={preview.html} />
            </div>
          )}

          {info.lastDays.sent + info.lastDays.waiting + info.lastDays.notSent > 0 && (
            <p className="ce-hint" style={{ marginTop: "1rem", display: "flex", gap: "0.4rem", alignItems: "center" }}>
              <Info aria-hidden style={{ width: 15, height: 15, flexShrink: 0 }} />
              Last {info.lastDays.days} days: {info.lastDays.sent} sent, {info.lastDays.waiting} waiting,{" "}
              {info.lastDays.failed} failed, {info.lastDays.notSent} held back.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
