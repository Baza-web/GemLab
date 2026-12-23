import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { salesSiteIsOn } from "../../../lib/sales-site";
import { DemoForm } from "./DemoForm";

export const metadata: Metadata = { title: "Book a demo" };

export default function DemoPage() {
  if (!salesSiteIsOn()) notFound();
  return (
    <section className="band first">
      <div className="wrap demo">
        <div>
          <h1>See it with one of your own stones</h1>
          <p className="lead">Tell us about your laboratory and we’ll reply by email to agree a time.</p>
          <ul className="expect">
            <li>
              <h2>Show us your certificate</h2>
              <p>Bring one you issue today. We’ll talk through how it would look in GemLab OS.</p>
            </li>
            <li>
              <h2>Try it with a real stone</h2>
              <p>Take it from intake to a printed certificate, and scan the code yourself.</p>
            </li>
            <li>
              <h2>Choose a plan</h2>
              <p>Start with the number of certificates you issue in a busy month.</p>
            </li>
          </ul>
        </div>
        <DemoForm />
      </div>
    </section>
  );
}
