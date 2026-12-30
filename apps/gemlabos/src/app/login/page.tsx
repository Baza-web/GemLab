"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogIn, QrCode as QrCodeIcon, ShieldCheck, Sparkles } from "lucide-react";
import { GemLabLogo } from "../../components/logo";
import { ApiError, login } from "../../lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [laboratorySlug, setLaboratorySlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // The "new password" page and its e-mail lead here with the name filled in.
  useEffect(() => {
    const known = new URLSearchParams(window.location.search).get("lab");
    if (known) setLaboratorySlug(known);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(laboratorySlug, email, password);
      router.replace("/dashboard");
    } catch (err) {
      // A password too short to be right is answered with a rule for programmers, a wrong one with "Invalid credentials".
      const wrong = err instanceof ApiError && (err.status === 400 || err.message === "Invalid credentials");
      setError(
        wrong
          ? "These details don’t match. Check the sign-in name, email and password."
          : err instanceof ApiError
            ? err.message
            : "We couldn’t sign you in. Check your connection, wait a minute and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="gl-login-shell">
      <aside className="gl-login-aside">
        <div className="gl-login-logo">
          <GemLabLogo size={54} />
        </div>
        <h2>Run your laboratory from one console.</h2>
        <p>
          GemLab OS is where laboratory staff receive stones, record their findings and issue certificates.
        </p>

        <div className="gl-login-feature">
          <Sparkles />
          <div className="gl-login-feature-text">
            <strong>Register in seconds</strong>
            Samples, gemstones and jewellery items with auto-generated passport numbers.
          </div>
        </div>
        <div className="gl-login-feature">
          <QrCodeIcon />
          <div className="gl-login-feature-text">
            <strong>Issue certificates with a live QR code</strong>
            Every issued certificate gets an instantly verifiable, tamper-evident QR link.
          </div>
        </div>
        <div className="gl-login-feature">
          <ShieldCheck />
          <div className="gl-login-feature-text">
            <strong>Built for trust</strong>
            Every verification re-checks the live record — never a cached result.
          </div>
        </div>
      </aside>

      <div className="gl-login-form-side">
        <form onSubmit={handleSubmit} className="gl-login-card">
          <div className="gl-login-logo gl-login-logo-phone">
            <GemLabLogo size={46} />
          </div>
          <h1 style={{ marginTop: 0, marginBottom: "0.2rem", fontSize: "1.5rem" }}>Welcome back</h1>
          <p style={{ color: "var(--gl-fg-muted)", fontSize: "0.92rem", marginTop: 0, marginBottom: "1.75rem" }}>
            Use your laboratory’s sign-in name, your email and your password.
          </p>

          <div className="gl-field">
            <label htmlFor="laboratorySlug">Laboratory sign-in name</label>
            <input
              id="laboratorySlug"
              value={laboratorySlug}
              onChange={(e) => setLaboratorySlug(e.target.value)}
              placeholder="e.g. my-laboratory"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />
          </div>

          <div className="gl-field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="gl-field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {error && <p className="gl-error" role="alert">{error}</p>}

          <button type="submit" className="gl-button" disabled={submitting} style={{ width: "100%" }}>
            {submitting ? (
              "Signing in…"
            ) : (
              <>
                <LogIn />
                Sign in
              </>
            )}
          </button>
          <p className="gl-login-help">
            <Link href="/forgot-password">Forgot your password or sign-in name?</Link>
          </p>
        </form>
      </div>
    </div>
  );
}
