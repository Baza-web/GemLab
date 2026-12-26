"use client";

import { useState } from "react";

export default function VerifyLandingPage() {
  const [value, setValue] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed) {
      // A full page load, not router.push: the router keeps a visited page for
      // 30 seconds, so a second check could show a result from before the
      // certificate was withdrawn.
      window.location.assign(`/verify/${encodeURIComponent(trimmed)}`);
    }
  }

  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "3.5rem 1.5rem" }}>
      <h1 style={{ color: "var(--gl-accent)", marginBottom: "0.25rem" }}>Verify a certificate</h1>
      <p className="verify-muted">
        Scanning the QR code printed on a certificate opens its result automatically. To verify
        manually, enter the certificate number below.
      </p>

      <form onSubmit={handleSubmit} className="gl-card" style={{ marginTop: "1.5rem" }}>
        <div className="gl-field">
          <label htmlFor="certificateNumber">Certificate number</label>
          <input
            id="certificateNumber"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. LAB-2026-000001"
            required
          />
        </div>
        <button type="submit" className="gl-button">
          Verify
        </button>
      </form>

      <p className="verify-live-notice" style={{ marginTop: "1.5rem" }}>
        Every check re-reads the issuing laboratory&rsquo;s live records. A photo or PDF of a certificate
        proves nothing by itself — always verify here, live.
      </p>
    </main>
  );
}
