"use client";

import { useState } from "react";
import { LogIn } from "lucide-react";
import { ApiError } from "../../lib/api";
import { platformLogin } from "../../lib/certificateStyleApi";

/** Sign-in of the platform owner. Separate from a laboratory's sign-in: a
 * laboratory account can never open these pages, and the reverse. */
export function PlatformSignIn({ onSignedIn, children }: { onSignedIn: () => void; children: React.ReactNode }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await platformLogin(email.trim(), password);
      onSignedIn();
    } catch (err) {
      setError(
        err instanceof ApiError && ![400, 401].includes(err.status)
          ? err.message
          : "This e-mail address and password do not match.",
      );
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="gl-login-card pf-signin">
      {children}
      <div className="gl-field">
        <label htmlFor="pf-email">Email</label>
        <input
          id="pf-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div className="gl-field">
        <label htmlFor="pf-password">Password</label>
        <input
          id="pf-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>
      {error && (
        <p className="gl-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="gl-button" disabled={busy} style={{ width: "100%", minHeight: 44 }}>
        <LogIn aria-hidden />
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
