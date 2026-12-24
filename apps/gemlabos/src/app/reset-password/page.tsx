"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ApiError, clearToken } from "../../lib/api";
import { setNewPassword } from "../../lib/passwordApi";

export default function ResetPasswordPage() {
  const token = useRef("");
  const [laboratory, setLaboratory] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Also when the link is opened in a tab that already shows this page: then
    // only the part after "#" changes and nothing is loaded again.
    function read() {
      if (!window.location.hash) return;
      token.current = window.location.hash.slice(1);
      // Out of the address bar and the browser's history.
      window.history.replaceState(null, "", window.location.pathname);
      setLaboratory(null);
      setError(null);
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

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
        {laboratory ? (
          <div role="status">
            <h1>Your new password is set</h1>
            <p className="gl-login-lead">
              Your laboratory’s sign-in name is <b>{laboratory}</b>. Anyone who was signed in with the old password has been
              signed out.
            </p>
            <Link href={`/login?lab=${encodeURIComponent(laboratory)}`} className="gl-button" style={{ width: "100%" }}>
              Sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h1>Set a new password</h1>
            <p className="gl-login-lead">Use at least 12 characters.</p>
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
