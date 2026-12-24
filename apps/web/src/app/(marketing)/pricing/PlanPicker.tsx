"use client";

import Link from "next/link";
import { useState } from "react";
import type { PublicPlan, SignupOffer } from "../../../lib/plans-api";

/** What the slider moves through: finer where laboratories choose between
 * small plans, coarser above. */
const VOLUMES = [5, 10, 15, 25, 40, 60, 80, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000];

const ADDS: Record<PublicPlan["tier"], string> = {
  STARTER: "Reports, QR verification, find and reprint",
  PROFESSIONAL: "Everything in Starter, with PVC cards, Google Drive copies and dispatch tracking",
  BUSINESS: "Everything in Professional, with a link to jewellery shops’ own systems",
  ENTERPRISE: "Everything in Business, with your own web address and help with set-up",
};

function price(plan: PublicPlan): string {
  if (plan.priceMonthly === null) return plan.tier === "ENTERPRISE" ? "By quote" : "Price to be confirmed";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: plan.currency,
    minimumFractionDigits: Number.isInteger(plan.priceMonthly) ? 0 : 2,
  }).format(plan.priceMonthly);
}

const upTo = (limit: number | null, one: string, many: string) =>
  limit === null ? `No limit on ${many}` : `${limit} ${limit === 1 ? one : many}`;

const packPrice = ({ amountCents, currency }: SignupOffer["starterPack"]) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2, minimumFractionDigits: amountCents % 100 ? 2 : 0 }).format(
    amountCents / 100,
  );

export function PlanPicker({ plans, signup }: { plans: PublicPlan[]; signup: SignupOffer | null }) {
  const [step, setStep] = useState(VOLUMES.indexOf(60));
  const volume = VOLUMES[step];
  const fits =
    plans.find((plan) => plan.maxCertificatesPerMonth === null || plan.maxCertificatesPerMonth >= volume) ??
    plans[plans.length - 1];

  return (
    <>
      <div className="picker">
        <label htmlFor="volume">How many certificates do you issue in a busy month?</label>
        <output htmlFor="volume">
          {volume}
          {step === VOLUMES.length - 1 ? " or more" : ""}
        </output>
        <input
          id="volume"
          type="range"
          min={0}
          max={VOLUMES.length - 1}
          value={step}
          aria-valuetext={`${volume} certificates`}
          onChange={(e) => setStep(Number(e.target.value))}
          style={{ "--filled": `${(step / (VOLUMES.length - 1)) * 100}%` } as React.CSSProperties}
        />
        <p aria-live="polite">
          {fits && (
            <>
              <b>{fits.name}</b> fits {volume} a month.
            </>
          )}
        </p>
      </div>

      <ul className="plans">
        {plans.map((plan) => (
          <li key={plan.tier} className={plan === fits ? "fits" : undefined}>
            <h2>{plan.name}</h2>
            <p className="plan-count">
              {plan.maxCertificatesPerMonth === null ? (
                <b>Agreed</b>
              ) : (
                <b>{plan.maxCertificatesPerMonth.toLocaleString("en-US")}</b>
              )}
              <span>certificates a month</span>
            </p>
            <p className="plan-price">
              {price(plan)}
              {plan.priceMonthly !== null && <span> a month</span>}
            </p>
            <ul className="plan-limits">
              <li>{upTo(plan.maxUsers, "staff member", "staff")}</li>
              <li>{upTo(plan.maxBranches, "branch", "branches")}</li>
              <li>{ADDS[plan.tier]}</li>
            </ul>
            {signup && plan.tier !== "ENTERPRISE" && plan.priceMonthly !== null ? (
              <a
                href={`${signup.url}?plan=${plan.tier}`}
                className={`button${plan === fits ? "" : " quiet"}`}
                aria-label={`Start ${plan.name}, ${signup.trialDays} days free`}
              >
                Start {signup.trialDays} days free
              </a>
            ) : (
              <Link href="/demo" className={`button${plan === fits ? "" : " quiet"}`} aria-label={`Book a demo of ${plan.name}`}>
                Book a demo
              </Link>
            )}
          </li>
        ))}
      </ul>

      {signup && (
        <div className="notice">
          <p>
            We check each new laboratory before it can start. Then you give a card and pay nothing for{" "}
            {signup.trialDays} days, then the monthly price until you cancel. Cancel in the free days and you pay nothing.
          </p>
          <p>
            Only want to try a few? <a href={`${signup.url}?plan=PACK`}>Buy {signup.starterPack.certificates} certificates for{" "}
            {packPrice(signup.starterPack)}</a>, once per laboratory, with no monthly payment.
          </p>
        </div>
      )}
    </>
  );
}
