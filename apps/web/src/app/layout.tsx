import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GEM LABS",
  description: "GEM LABS — Gemstone & Jewellery Laboratory Operating System, by Baza Group.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
