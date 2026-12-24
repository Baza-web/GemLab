"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError } from "../../lib/api";
import { fetchSignupOffer, signUp, type SignupOffer } from "../../lib/billingApi";
import "./signup.css";

const PLAN = /^(STARTER|PROFESSIONAL|BUSINESS|PACK)$/;

export default function SignupPage() {
  const router = useRouter();
  const [offer, setOffer] = useState<SignupOffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchSignupOffer().then(setOffer, () => setOffer({ open: false }));
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "");
    setError(null);
    setBusy(true);
    try {
      await signUp({
        laboratoryName: value("laboratoryName"),
        country: value("country"),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        fullName: value("fullName"),
        email: value("email"),
        password: value("password"),
        website: value("website"),
      });
      const wanted = new URLSearchParams(window.location.search).get("plan") ?? "";
      router.replace(`/dashboard/billing${PLAN.test(wanted) ? `?plan=${wanted}` : ""}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="gl-signup">
      <div className="gl-login-card">
        <h1 className="gl-signup-title">Create your laboratory</h1>
        {!offer ? (
          <div className="gl-skeleton" style={{ height: 320, marginTop: "1.5rem" }} role="status" aria-label="Loading" />
        ) : !offer.open ? (
          <>
            <p className="gl-signup-lead">Online sign-up isn’t open right now. Please try again later.</p>
            <Link href="/login">Sign in to an existing laboratory</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <p className="gl-signup-lead">
              Next you choose a plan, free for {offer.trialDays} days. You see the price and the first payment date before
              you enter a card.
            </p>
            <div className="gl-field">
              <label htmlFor="laboratoryName">Laboratory name</label>
              <input id="laboratoryName" name="laboratoryName" autoComplete="organization" minLength={2} maxLength={120} required />
            </div>
            <div className="gl-field">
              <label htmlFor="country">Country</label>
              <input id="country" name="country" autoComplete="country-name" minLength={2} maxLength={80} required />
            </div>
            <div className="gl-field">
              <label htmlFor="fullName">Your name</label>
              <input id="fullName" name="fullName" autoComplete="name" minLength={2} maxLength={120} required />
            </div>
            <div className="gl-field">
              <label htmlFor="email">Email</label>
              <input id="email" name="email" type="email" autoComplete="username" maxLength={200} required />
            </div>
            <div className="gl-field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                aria-describedby="password-hint"
                minLength={12}
                maxLength={200}
                required
              />
              <p id="password-hint" className="gl-signup-hint">
                At least 12 characters
              </p>
            </div>
            {/* For robots only: hidden from people and from screen readers. */}
            <div className="gl-signup-trap" aria-hidden="true">
              <label htmlFor="website">Leave this empty</label>
              <input id="website" name="website" tabIndex={-1} autoComplete="off" />
            </div>
            {error && (
              <p className="gl-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="gl-button" disabled={busy} style={{ width: "100%" }}>
              {busy ? "Creating…" : "Create laboratory"}
            </button>
            <p className="gl-signup-foot">
              Already have one? <Link href="/login">Sign in</Link>
            </p>
          </form>
        )}
      </div>
    </main>
  );
}
