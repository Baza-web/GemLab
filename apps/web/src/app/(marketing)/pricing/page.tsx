import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { fetchPlans, fetchSignupOffer } from "../../../lib/plans-api";
import { salesSiteIsOn } from "../../../lib/sales-site";
import { PlanPicker } from "./PlanPicker";

export const metadata: Metadata = { title: "Pricing" };

export default async function PricingPage() {
  if (!salesSiteIsOn()) notFound();
  const [plans, signup] = await Promise.all([fetchPlans(), fetchSignupOffer()]);

  return (
    <>
      <section className="band first">
        <div className="wrap">
          <h1>Pay for the certificates you issue</h1>
          {plans ? (
            <PlanPicker plans={plans} signup={signup} />
          ) : (
            <div className="notice" role="status">
              <p>
                We can’t show the plans right now. Reload the page in a moment, or <Link href="/demo">book a demo</Link>{" "}
                and we’ll go through them with you.
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="band dark">
        <div className="wrap">
          <h2>Only a newly issued certificate counts</h2>
          <div className="pairs counting">
            <div>
              <h3>Counts once</h3>
              <p>Issuing a certificate, in as many formats as you like.</p>
            </div>
            <div>
              <h3>Never counts</h3>
              <p>Drafts, previews, reprints and QR code checks.</p>
            </div>
            <div>
              <h3>Before the limit</h3>
              <p>You see a warning when a fifth of the month’s certificates are left.</p>
            </div>
            <div>
              <h3>At the limit</h3>
              <p>
                New certificates wait until you move to a larger plan or the month renews. Certificates already issued
                stay valid and can still be checked and reprinted.
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
