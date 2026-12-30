import type { Metadata } from "next";
import { siteFonts } from "../lib/fonts";
import "./verify/verify.css";

export const metadata: Metadata = { title: { absolute: "Page not found | GemLab OS" } };

/** A wrong web address. It must never look like the answer for a certificate, so it says what it is about. */
export default function NotFound() {
  return (
    <div className={`check ${siteFonts}`}>
      <header className="check-header">
        <span className="check-brand">GemLab OS</span>
        <a href="/verify">Check a certificate</a>
      </header>
      <main className="check-message">
        <h1 className="check-word is-unknown">No page here</h1>
        <p className="check-lead">
          This web address is old or mistyped. That says nothing about a certificate. To check one, type its number.
        </p>
        <a className="check-button" href="/verify">
          Check a certificate
        </a>
      </main>
    </div>
  );
}
