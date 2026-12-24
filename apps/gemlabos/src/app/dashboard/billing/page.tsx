"use client";

import { useEffect, useState } from "react";
import { ApiError } from "../../../lib/api";
import {
  buyStarterPack,
  changePlan,
  fetchBilling,
  longDate,
  money,
  openBillingPortal,
  refreshBilling,
  startPlan,
  type Billing,
  type PlanTier,
  type SellablePlan,
} from "../../../lib/billingApi";
import { AllowanceNote } from "../AllowanceNote";
import "./billing.css";

const DAY_MS = 24 * 60 * 60 * 1000;

function describe(billing: Billing): { title: string; text: string } {
  const { status, plan, plans, trialEndsAt, renewsAt, cancelAtPeriodEnd } = billing;
  const name = plan?.name ?? "";
  const own = plans.find((item) => item.tier === plan?.tier);
  const price = own ? `${money(billing.cardPriceMonthly ?? own.priceMonthly, own.currency)} a month` : "the monthly price";
  if (billing.awaitingApproval) {
    return {
      title: "We’re checking your laboratory",
      text: "Certificates here can be checked by anyone, so we look at each new laboratory first. You can look around, register stones and prepare drafts now. Come back here to choose a plan once the check is done.",
    };
  }
  if (status === "INCOMPLETE") {
    return { title: "Choose how to start", text: "You can look around now. To issue certificates, choose a plan or the starter pack." };
  }
  if (status === "CANCELLED") {
    return {
      title: "Your plan has ended",
      text: "Drafts are kept, and issued certificates can still be checked and reprinted. Choose a plan to issue again.",
    };
  }
  if (cancelAtPeriodEnd && renewsAt) {
    return {
      title: `${name}, ending on ${longDate(renewsAt)}`,
      text: "You won’t be charged again. To keep the plan, open “Card, bills and cancelling”.",
    };
  }
  if (status === "TRIALING" && trialEndsAt) {
    return {
      title: `${name}, free until ${longDate(trialEndsAt)}`,
      text: `Then ${price} from your card. Cancel before that date and you pay nothing.`,
    };
  }
  if (status === "PAST_DUE") {
    return {
      title: `${name}: your last payment failed`,
      text: "Please check your card under “Card, bills and cancelling”. You can keep working while we try again.",
    };
  }
  return { title: name, text: renewsAt ? `Next payment: ${price.replace(" a month", "")} on ${longDate(renewsAt)}.` : "" };
}

export default function BillingPage() {
  const [billing, setBilling] = useState<Billing | null>(null);
  const [wanted, setWanted] = useState("");
  const [upgrade, setUpgrade] = useState<SellablePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setWanted(query.get("plan") ?? "");
    const back = query.get("from") === "payment";
    (back ? refreshBilling() : fetchBilling()).then(setBilling, (err) =>
      setError(err instanceof ApiError ? err.message : "We couldn’t load your plan. Reload the page."),
    );
    // Coming back here with the browser's Back button from Stripe's page
    // restores this page as it was left, with its buttons still switched off.
    const wake = (event: PageTransitionEvent) => event.persisted && setBusy(false);
    window.addEventListener("pageshow", wake);
    return () => window.removeEventListener("pageshow", wake);
  }, []);

  async function run(work: () => Promise<Billing | { url: string }>) {
    setError(null);
    setBusy(true);
    try {
      const result = await work();
      if ("url" in result) {
        window.location.assign(result.url);
        return;
      }
      setBilling(result);
      setUpgrade(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    }
    setBusy(false);
  }

  const header = (
    <div className="gl-page-header">
      <h1 className="gl-page-title">Plan and payment</h1>
    </div>
  );
  const problem = error && (
    <p className="gl-error" role="alert">
      {error}
    </p>
  );

  if (!billing) {
    return (
      <div>
        {header}
        {problem || <div className="gl-skeleton" style={{ height: 220 }} role="status" aria-label="Loading" />}
      </div>
    );
  }

  const { status, plans, starterPack, trialDays } = billing;
  const canStart = !billing.awaitingApproval && (status === "INCOMPLETE" || status === "CANCELLED");
  const current = plans.findIndex((item) => item.tier === billing.plan?.tier);
  const { title, text } = describe(billing);
  const packPrice = money(starterPack.amountCents / 100, starterPack.currency);

  function button(plan: SellablePlan, index: number) {
    if (billing!.awaitingApproval) return null;
    if (canStart) {
      return (
        <button type="button" className="gl-button" disabled={busy} onClick={() => run(() => startPlan(plan.tier as PlanTier))}>
          {trialDays ? `Start ${trialDays} days free` : `Start ${plan.name}`}
        </button>
      );
    }
    if (index === current) return <p className="gl-plan-own">Your plan</p>;
    if (billing!.cancelAtPeriodEnd || !(status === "TRIALING" || (status === "ACTIVE" && index > current))) return null;
    return (
      <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setUpgrade(plan)}>
        Move to {plan.name}
      </button>
    );
  }

  return (
    <div>
      {header}
      {billing.testMode && billing.enabled && (
        <p className="gl-billing-test">Test mode: no real money is taken. Use the card 4242 4242 4242 4242.</p>
      )}
      {problem}

      {billing.arranged || !billing.enabled ? (
        <div className="gl-card">
          <h2 className="gl-card-title">{billing.plan?.name ?? "Your plan"}</h2>
          <p className="gl-billing-text">Your plan is arranged with GemLog OS directly. Contact us to change it.</p>
        </div>
      ) : (
        <>
          <section className="gl-card gl-billing-now">
            <h2 className="gl-billing-title">{title}</h2>
            <p className="gl-billing-text">{text}</p>
            {!(status === "INCOMPLETE" && !starterPack.bought) && (
              <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => run(openBillingPortal)}>
                Card, bills and cancelling
              </button>
            )}
            <p className="gl-billing-code">
              Your laboratory’s sign-in name: <b>{billing.laboratoryCode}</b>
            </p>
          </section>

          {!billing.awaitingApproval && (!canStart || billing.allowance.packRemaining > 0) && <AllowanceNote allowance={billing.allowance} />}

          <ul className="gl-plans">
            {plans.map((plan, index) => (
              <li
                key={plan.tier}
                className={`gl-card gl-plan${(canStart || billing.awaitingApproval ? plan.tier === wanted : index === current) ? " is-marked" : ""}`}
              >
                <h2>{plan.name}</h2>
                <p className="gl-plan-price">
                  <b>{money((!canStart && index === current && billing.cardPriceMonthly) || plan.priceMonthly, plan.currency)}</b> a month
                </p>
                <p className="gl-billing-text">
                  {plan.maxCertificatesPerMonth === null
                    ? "No limit on certificates"
                    : `${plan.maxCertificatesPerMonth} certificates a month`}
                </p>
                {canStart && (
                  <p className="gl-billing-text">
                    {trialDays
                      ? `Free today. First payment ${money(plan.priceMonthly, plan.currency)} on ${longDate(new Date(Date.now() + trialDays * DAY_MS))}, then every month until you cancel.`
                      : `${money(plan.priceMonthly, plan.currency)} today, then every month until you cancel.`}
                  </p>
                )}
                {button(plan, index)}
              </li>
            ))}
          </ul>

          {upgrade && (
            <section className="gl-card gl-billing-confirm" role="alertdialog" aria-labelledby="confirm-title">
              <h2 id="confirm-title" className="gl-billing-title">
                Move to {upgrade.name}?
              </h2>
              <p className="gl-billing-text">
                {status === "TRIALING"
                  ? `Nothing is charged now. After your free days you pay ${money(upgrade.priceMonthly, upgrade.currency)} a month.`
                  : `Your card is charged now for the difference until ${billing.renewsAt ? longDate(billing.renewsAt) : "your next payment"}, then ${money(upgrade.priceMonthly, upgrade.currency)} a month.`}
              </p>
              <div className="gl-billing-actions">
                <button
                  type="button"
                  className="gl-button"
                  autoFocus
                  disabled={busy}
                  onClick={() => run(() => changePlan(upgrade.tier, status === "TRIALING"))}
                >
                  {busy ? "Changing…" : `Move to ${upgrade.name}`}
                </button>
                <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => setUpgrade(null)}>
                  Keep my plan
                </button>
              </div>
            </section>
          )}

          {!starterPack.bought && (
            <section className={`gl-card gl-pack${wanted === "PACK" ? " is-marked" : ""}`}>
              <div>
                <h2 className="gl-billing-title">
                  Starter pack: {starterPack.certificates} certificates for {packPrice}
                </h2>
                <p className="gl-billing-text">
                  Paid once, with no monthly payment. One per laboratory. The certificates don’t expire.
                </p>
              </div>
              {!billing.awaitingApproval && (
                <button type="button" className="gl-button-secondary" disabled={busy} onClick={() => run(buyStarterPack)}>
                  Buy for {packPrice}
                </button>
              )}
            </section>
          )}
          <p className="gl-billing-text">Card payments are handled by Stripe. We never see or keep your card number.</p>
        </>
      )}
    </div>
  );
}
