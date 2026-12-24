"use client";

import { useCallback, useEffect, useState } from "react";
import {
  approveLaboratory,
  fetchAdminLaboratories,
  holdLaboratory,
  isAdminSignedIn,
  signInAdmin,
  signOutAdmin,
  type AdminLaboratory,
} from "../../lib/adminApi";
import { ApiError } from "../../lib/api";
import "./admin.css";

const day = (value: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Please try again.");

function SignIn({ notice, onDone }: { notice: string | null; onDone: () => void }) {
  const [error, setError] = useState<string | null>(notice);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    setBusy(true);
    try {
      await signInAdmin(String(form.get("email")).trim(), String(form.get("password")));
      onDone();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "The email or password is not right." : messageOf(err));
      setBusy(false);
    }
  }

  return (
    <main className="gl-login-alone">
      <form onSubmit={submit} className="gl-login-card">
        <h1>Platform owner</h1>
        <p className="gl-login-lead">This is your own sign-in, not a laboratory’s.</p>
        <div className="gl-field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="username" required />
        </div>
        <div className="gl-field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        {error && (
          <p className="gl-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="gl-button" disabled={busy} style={{ width: "100%" }}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

type Ask = { laboratory: AdminLaboratory; decision: "approve" | "hold" };

export default function AdminPage() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [laboratories, setLaboratories] = useState<AdminLaboratory[] | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const signOut = useCallback((why: string | null) => {
    signOutAdmin();
    setLaboratories(null);
    setAsk(null);
    setDone(null);
    setNotice(why);
    setSignedIn(false);
  }, []);

  const load = useCallback(async () => {
    try {
      setLaboratories(await fetchAdminLaboratories());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) signOut("Please sign in again.");
      else setError(messageOf(err));
    }
  }, [signOut]);

  useEffect(() => setSignedIn(isAdminSignedIn()), []);
  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  async function decide({ laboratory, decision }: Ask) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { emailed } = await (decision === "approve" ? approveLaboratory : holdLaboratory)(laboratory.id);
      setDone(
        decision === "hold"
          ? `${laboratory.name} is ${laboratory.neverApproved ? "not approved" : "on hold"}.`
          : `${laboratory.name} can start now.${
              laboratory.neverApproved ? (emailed ? " We told them by email." : " They were not told by email, so please let them know.") : ""
            }`,
      );
      setAsk(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) signOut("Please sign in again.");
      else setError(messageOf(err));
    }
    setBusy(false);
  }

  if (signedIn === null) return null;
  if (!signedIn) {
    return (
      <SignIn
        notice={notice}
        onDone={() => {
          setNotice(null);
          setError(null);
          setSignedIn(true);
        }}
      />
    );
  }

  const waiting = laboratories?.filter(({ state }) => state === "WAITING") ?? [];
  const others = laboratories?.filter(({ state }) => state !== "WAITING") ?? [];

  const card = (laboratory: AdminLaboratory) => {
    const asking = ask?.laboratory.id === laboratory.id ? ask.decision : null;
    return (
      <li key={laboratory.id} className="gl-card">
        <h3>{laboratory.name}</h3>
        <p>{laboratory.country}</p>
        <dl>
          <div>
            <dt>Owner</dt>
            <dd>{laboratory.owner ? `${laboratory.owner.fullName}, ${laboratory.owner.email}` : "Not set"}</dd>
          </div>
          <div>
            <dt>{laboratory.signedUpOnline ? "Signed up" : "Added"}</dt>
            <dd>{day(laboratory.createdAt)}</dd>
          </div>
          <div>
            <dt>Sign-in name</dt>
            <dd>{laboratory.slug}</dd>
          </div>
          {laboratory.state !== "WAITING" && (
            <div>
              <dt>Plan</dt>
              <dd>
                {laboratory.plan ?? "Not chosen yet"}, {laboratory.certificatesIssued}{" "}
                {laboratory.certificatesIssued === 1 ? "certificate" : "certificates"} issued
              </dd>
            </div>
          )}
        </dl>
        {laboratory.state === "ON_HOLD" && (
          <p className="gl-badge gl-badge-neutral">
            {laboratory.neverApproved ? "Not approved" : "On hold"}: its staff can’t sign in
          </p>
        )}
        {laboratory.state === "ON_HOLD" && laboratory.cardIsCharged && (
          <p className="gl-error">Its card is still being charged. End its plan in Stripe.</p>
        )}

        {asking ? (
          <div className="gl-admin-ask" role="group" aria-label={`Decision for ${laboratory.name}`}>
            <p>
              {asking === "approve"
                ? laboratory.neverApproved
                  ? "Its certificates will show as valid on your site under this name. Are you sure they are who they say?"
                  : "Its staff can sign in and work again."
                : "Its staff can’t sign in any more. Issued certificates can still be checked, and nothing is deleted."}
            </p>
            <button
              type="button"
              className="gl-button"
              autoFocus
              disabled={busy}
              onClick={() => decide({ laboratory, decision: asking })}
            >
              {busy
                ? "One moment…"
                : asking === "approve"
                  ? laboratory.neverApproved
                    ? "Yes, approve"
                    : "Yes, open again"
                  : laboratory.neverApproved
                    ? "Yes, don’t approve"
                    : "Yes, put on hold"}
            </button>
            <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setAsk(null)}>
              Go back
            </button>
          </div>
        ) : (
          <div className="gl-admin-ask">
            {laboratory.state !== "OPEN" && (
              <button
                type="button"
                className="gl-button"
                aria-label={`${laboratory.neverApproved ? "Approve" : "Open again"}: ${laboratory.name}`}
                onClick={() => setAsk({ laboratory, decision: "approve" })}
              >
                {laboratory.neverApproved ? "Approve" : "Open again"}
              </button>
            )}
            {laboratory.state !== "ON_HOLD" &&
              (laboratory.cardIsCharged ? (
                <p>Pays by card. To put it on hold, end its plan in Stripe first.</p>
              ) : (
                <button
                  type="button"
                  className="gl-button-secondary"
                  aria-label={`${laboratory.state === "WAITING" ? "Don’t approve" : "Put on hold"}: ${laboratory.name}`}
                  onClick={() => setAsk({ laboratory, decision: "hold" })}
                >
                  {laboratory.state === "WAITING" ? "Don’t approve" : "Put on hold"}
                </button>
              ))}
          </div>
        )}
      </li>
    );
  };

  return (
    <main className="gl-admin">
      <header>
        <h1>Laboratories</h1>
        <button type="button" className="gl-button-secondary" onClick={() => signOut(null)}>
          Sign out
        </button>
      </header>
      <p className="gl-admin-done" role="status">
        {done}
      </p>
      {error && (
        <p className="gl-error" role="alert">
          {error}
        </p>
      )}
      {!laboratories ? (
        !error && <div className="gl-skeleton" style={{ height: 220 }} />
      ) : (
        <>
          <h2>Waiting for you{waiting.length > 0 && ` (${waiting.length})`}</h2>
          {waiting.length ? <ul>{waiting.map(card)}</ul> : <p className="gl-login-lead">Nobody is waiting. New sign-ups appear here.</p>}
          {others.length > 0 && (
            <>
              <h2>All other laboratories</h2>
              <ul>{others.map(card)}</ul>
            </>
          )}
        </>
      )}
    </main>
  );
}
