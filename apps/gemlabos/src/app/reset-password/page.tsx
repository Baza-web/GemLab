"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { GemLabLogo } from "../../components/logo";
import { ApiError, clearToken } from "../../lib/api";
import { setNewPassword } from "../../lib/passwordApi";

export default function ResetPasswordPage() {
  const token = useRef("");
  const [email, setEmail] = useState("");
  /** null until the address has been read. */
  const [complete, setComplete] = useState<boolean | null>(null);
  const done = useRef<HTMLHeadingElement>(null);
  const [laboratory, setLaboratory] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Also when the link is opened in a tab that already shows this page: then
    // only the part after "#" changes and nothing is loaded again.
    function read() {
      if (!window.location.hash) {
        setComplete(!!token.current);
        return;
      }
      const [, secret, address] = /^#([^~]*)~?(.*)$/.exec(window.location.hash) ?? ["", "", ""];
      token.current = secret;
      setComplete(/^[\w-]{43}$/.test(secret));
      try {
        // Anyone can write a link, so nothing but an address is ever shown.
        const name = decodeURIComponent(address);
        setEmail(name.length <= 200 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/.test(name) ? name : "");
      } catch {
        setEmail("");
      }
      // Out of the address bar and the browser's history.
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setLaboratory(null);
      setError(null);
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  useEffect(() => {
    if (laboratory) done.current?.focus();
  }, [laboratory]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    if (form.get("password") !== form.get("again")) {
      setError("The two passwords are not the same.");
      return;
    }
    setBusy(true);
    try {
      const { laboratoryCode } = await setNewPassword(token.current, String(form.get("password")));
      clearToken();
      setLaboratory(laboratoryCode);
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
        {laboratory ? (
          <div>
            <h1 ref={done} tabIndex={-1}>
              Your new password is set
            </h1>
            <p className="gl-login-lead">
              Your laboratory’s sign-in name is <b>{laboratory}</b>. Anyone who was signed in with the old password has been
              signed out.
            </p>
            <Link href={`/login?lab=${encodeURIComponent(laboratory)}`} className="gl-button" style={{ width: "100%" }}>
              Sign in
            </Link>
          </div>
        ) : complete === null ? null : !complete ? (
          <div>
            <h1>This link is not complete</h1>
            <p className="gl-login-lead">Open it again from the email, or ask for a new one.</p>
            <Link href="/forgot-password" className="gl-button" style={{ width: "100%" }}>
              Send a new link
            </Link>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h1>Set a new password</h1>
            <p className="gl-login-lead">
              {email && (
                <>
                  For <b>{email}</b>.{" "}
                </>
              )}
              Use at least 12 characters.
            </p>
            {/* For password managers, so they save the password under this name. */}
            <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
            <div className="gl-field">
              <label htmlFor="password">New password</label>
              <input id="password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required />
            </div>
            <div className="gl-field">
              <label htmlFor="again">New password again</label>
              <input id="again" name="again" type="password" autoComplete="new-password" minLength={12} maxLength={200} required />
            </div>
            {error && (
              <p className="gl-error" role="alert">
                {error} {/link/.test(error) && <Link href="/forgot-password">Send a new link</Link>}
              </p>
            )}
            <button type="submit" className="gl-button" disabled={busy} style={{ width: "100%" }}>
              {busy ? "Saving…" : "Save new password"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
