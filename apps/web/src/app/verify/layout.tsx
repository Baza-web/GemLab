import type { Metadata } from "next";
import Link from "next/link";
import { siteFonts } from "../../lib/fonts";
import "./verify.css";

export const metadata: Metadata = {
  title: "Check a certificate | GemLog OS",
  description: "Check a gem or jewellery certificate against the issuing laboratory’s live record.",
};

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`check ${siteFonts}`}>
      <header className="check-header">
        <Link href="/" className="check-brand">
          GemLog OS
        </Link>
        <Link href="/verify">Check a certificate</Link>
      </header>
      {children}
    </div>
  );
}
