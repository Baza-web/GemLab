import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GemlabOS",
  description: "GemlabOS — internal operations console for GEM LABS laboratory staff, by Baza Group.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
