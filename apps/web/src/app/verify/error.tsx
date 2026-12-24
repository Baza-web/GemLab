"use client";

/** Shown when the live record could not be read. It must never look like a
 * result: the certificate has been neither confirmed nor rejected. */
export default function VerifyError() {
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <div className="gl-card" role="alert">
        <h1 style={{ margin: "0 0 0.5rem", fontSize: "1.5rem" }}>We couldn’t check this certificate</h1>
        <p>
          The laboratory’s records can’t be reached right now. This does not mean the certificate is good or bad. Wait a
          minute, then try again.
        </p>
        <button type="button" className="gl-button" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
      <a href="/verify" className="verify-again">
        Check another certificate
      </a>
    </main>
  );
}
