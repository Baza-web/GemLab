import type { Metadata } from "next";
import { Bricolage_Grotesque, Instrument_Sans } from "next/font/google";
import Link from "next/link";
import "./site.css";

const heading = Bricolage_Grotesque({ subsets: ["latin"], variable: "--site-heading" });
const text = Instrument_Sans({ subsets: ["latin"], variable: "--site-text" });

// SALES_SITE_ENABLED and the plans are read for each request.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "GemLab OS: certificate software for gem laboratories", template: "%s | GemLab OS" },
  description: "Intake, testing, certificates and live verification for gem and jewellery laboratories.",
  // Remove when the site is launched (docs/sales-site.md).
  robots: { index: false, follow: false },
};

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`site ${heading.variable} ${text.variable}`}>
      <a className="skip" href="#content">
        Skip to the page
      </a>
      <header className="site-header">
        <div className="wrap">
          <Link href="/" className="brand">
            GemLab OS
          </Link>
          <nav aria-label="Main">
            <Link href="/pricing">Pricing</Link>
            <Link href="/verify">Check a certificate</Link>
          </nav>
          <Link href="/demo" className="button">
            Book a demo
          </Link>
        </div>
      </header>
      <main id="content">{children}</main>
      <footer className="site-footer">
        <div className="wrap">
          <p className="brand">GemLab OS</p>
          <p>Certificate software for gem and jewellery laboratories, by Baza Group.</p>
          <nav aria-label="Footer">
            <Link href="/pricing">Pricing</Link>
            <Link href="/demo">Book a demo</Link>
            <Link href="/verify">Check a certificate</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
