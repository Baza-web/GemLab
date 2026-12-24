import Link from "next/link";
import { CircleAlert, FileCheck2, TriangleAlert } from "lucide-react";
import type { CertificateAllowance } from "../../lib/types";
import "./allowance.css";

function renewalDate(allowance: CertificateAllowance): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: allowance.timeZone,
    day: "numeric",
    month: "long",
  }).format(new Date(allowance.renewsAt));
}

/** Whether the server would refuse to issue another certificate now. */
export function issuingIsPaused(allowance: CertificateAllowance | null): boolean {
  return (
    !!allowance &&
    (allowance.awaitingApproval ||
      (allowance.packRemaining === 0 &&
        (allowance.state === "USED_UP" || allowance.state === "STOPPED" || allowance.state === "NOT_STARTED")))
  );
}

/** This month's certificate allowance: how much of the plan is used, when it
 * renews and, near or at the limit, what that means for the person issuing. */
export function AllowanceNote({ allowance }: { allowance: CertificateAllowance }) {
  const { state, used, limit, remaining, packRemaining, plan } = allowance;

  if (allowance.awaitingApproval) {
    return (
      <section className="gl-allowance is-warning" role="status">
        <TriangleAlert aria-hidden="true" />
        <div className="gl-allowance-body">
          <p className="gl-allowance-title">We’re checking your laboratory</p>
          <p className="gl-allowance-text">
            You can register stones and prepare drafts now. Issuing certificates opens once the check is done.
          </p>
        </div>
      </section>
    );
  }

  if (packRemaining > 0 && (state === "USED_UP" || state === "STOPPED" || state === "NOT_STARTED")) {
    return (
      <section className="gl-allowance" role="status">
        <FileCheck2 aria-hidden="true" />
        <div className="gl-allowance-body">
          <p className="gl-allowance-title">
            {packRemaining} {packRemaining === 1 ? "certificate" : "certificates"} left in your starter pack
          </p>
          <p className="gl-allowance-text">Drafts and reprints don’t count. After that, a monthly plan is needed.</p>
        </div>
      </section>
    );
  }

  if (state === "NOT_STARTED") {
    return (
      <section className="gl-allowance is-warning" role="status">
        <TriangleAlert aria-hidden="true" />
        <div className="gl-allowance-body">
          <p className="gl-allowance-title">Choose a plan to issue certificates</p>
          <p className="gl-allowance-text">
            You can register stones and prepare drafts now. <Link href="/dashboard/billing">Plan and payment</Link>
          </p>
        </div>
      </section>
    );
  }

  if (state === "STOPPED") {
    return (
      <section className="gl-allowance is-stopped" role="status">
        <CircleAlert aria-hidden="true" />
        <div className="gl-allowance-body">
          <p className="gl-allowance-title">The subscription has ended</p>
          <p className="gl-allowance-text">
            New certificates can’t be issued. Drafts are kept, and issued certificates can still be checked and
            reprinted. Contact GemLog OS to start again.
          </p>
        </div>
      </section>
    );
  }

  if (limit === null) {
    return (
      <section className="gl-allowance" role="status">
        <FileCheck2 aria-hidden="true" />
        <div className="gl-allowance-body">
          <p className="gl-allowance-title">
            {used} {used === 1 ? "certificate" : "certificates"} issued this month
          </p>
          <p className="gl-allowance-text">{plan.name} plan, no monthly limit.</p>
        </div>
      </section>
    );
  }

  const usedUp = state === "USED_UP";
  const nearly = state === "NEARLY_USED";
  const Icon = usedUp ? CircleAlert : nearly ? TriangleAlert : FileCheck2;

  return (
    <section className={`gl-allowance${usedUp ? " is-stopped" : nearly ? " is-warning" : ""}`} role="status">
      <Icon aria-hidden="true" />
      <div className="gl-allowance-body">
        <p className="gl-allowance-title">
          {usedUp
            ? `All ${limit} certificates for this month are issued`
            : nearly
              ? `${remaining} ${remaining === 1 ? "certificate" : "certificates"} left this month`
              : `${used} of ${limit} certificates issued this month`}
        </p>
        <div className="gl-allowance-bar" aria-hidden="true">
          <span style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
        </div>
        <p className="gl-allowance-text">
          {usedUp
            ? `Your drafts are kept. You can issue them from ${renewalDate(allowance)}, or sooner on a larger plan. Reprinting still works.`
            : `${nearly ? `${used} of ${limit} used on the ${plan.name} plan.` : `${plan.name} plan.`} Renews on ${renewalDate(allowance)}. Drafts and reprints don’t count.`}
        </p>
      </div>
    </section>
  );
}
