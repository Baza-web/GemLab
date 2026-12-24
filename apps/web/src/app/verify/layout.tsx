import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Check a certificate | GemLog OS",
  description: "Check a gem or jewellery certificate against the issuing laboratory’s live record.",
};

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
