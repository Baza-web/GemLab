import type { Metadata } from "next";
import { siteFonts } from "../../lib/fonts";
import "./verify.css";

export const metadata: Metadata = {
  title: "Check a certificate | GemLab OS",
  description: "Check a gem or jewellery certificate against the issuing laboratory’s live record.",
};

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`check ${siteFonts}`}>
      <header className="check-header">
        {/* Plain links: the router would keep a result for the Back button and
            show it again without asking the laboratory's record. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="check-brand">
          GemLog OS
        </a>
        <a href="/verify">Check a certificate</a>
      </header>
      {children}
    </div>
  );
}
