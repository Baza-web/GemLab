"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GemLabLogo } from "../../components/logo";
import { ApiError } from "../../lib/api";
import { askForPasswordLink } from "../../lib/passwordApi";

export default function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sent = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (sentTo) sent.current?.focus();
  }, [sentTo]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setError(null);
    setBusy(true);
    try {
      await askForPasswordLink(email);
      setSentTo(email);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    }
    setBusy(false);
  }

  return (
    <main className="gl-login-alone">
      <div className="gl-login-card">
        <a href="/login" className="gl-login-logo gl-login-logo-link" aria-label="GemLab OS, sign in">
          <GemLabLogo size={46} />
        </a>
        {sentTo ? (
          <div>
            <h1 ref={sent} tabIndex={-1}>
              Check your email
            </h1>
            <p className="gl-login-lead">
              If <b>{sentTo}</b> belongs to a laboratory, a message is on its way. It has your sign-in name and a link that
              works for one hour. Look in the spam folder too.
            </p>
            <button type="button" className="gl-button-secondary" onClick={() => setSentTo(null)}>
              Use another email
            </button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h1>Forgot your password?</h1>
            <p className="gl-login-lead">
              Enter your email address. We’ll send your laboratory’s sign-in name and a link to set a new password.
            </p>
            <div className="gl-field">
              <label htmlFor="email">Email</label>
              <input id="email" name="email" type="email" autoComplete="username" maxLength={200} required />
            </div>
            {error && (
              <p className="gl-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="gl-button" disabled={busy} style={{ width: "100%" }}>
              {busy ? "Sending…" : "Send the link"}
            </button>
          </form>
        )}
        <p className="gl-login-help">
          <Link href="/login">Back to sign in</Link>
        </p>
      </div>
    </main>
  );
}
