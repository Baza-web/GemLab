"use client";

/** Shown when the live record could not be read. It must never look like a
 * result: the certificate has been neither confirmed nor rejected. */
export default function VerifyError() {
  return (
    <main className="check-message" role="alert">
      <h1 className="check-word is-unknown">Not checked</h1>
      <p className="check-lead">
        We couldn’t reach the laboratory’s records. This does not mean the certificate is good or bad. Wait a minute, then
        try again.
      </p>
      <button type="button" onClick={() => window.location.reload()}>
        Try again
      </button>
    </main>
  );
}
