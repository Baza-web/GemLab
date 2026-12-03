"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, login } from "../../lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [laboratorySlug, setLaboratorySlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(laboratorySlug, email, password);
      router.replace("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center" }}>
      <form onSubmit={handleSubmit} className="gl-card" style={{ width: 360 }}>
        <h1 style={{ marginTop: 0, fontSize: "1.3rem" }}>GemlabOS</h1>
        <p style={{ color: "var(--gl-fg-muted)", fontSize: "0.85rem", marginTop: "-0.5rem" }}>
          Internal operations console
        </p>

        <div className="gl-field">
          <label htmlFor="laboratorySlug">Laboratory</label>
          <input
            id="laboratorySlug"
            value={laboratorySlug}
            onChange={(e) => setLaboratorySlug(e.target.value)}
            placeholder="e.g. grl-ceylon"
            required
          />
        </div>

        <div className="gl-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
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
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        {error && <p className="gl-error">{error}</p>}

        <button type="submit" className="gl-button" disabled={submitting} style={{ width: "100%" }}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
