import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--gl-font-sans" });

export const metadata: Metadata = {
  title: "GemlabOS",
  description: "GemlabOS — internal operations console for GEM LABS laboratory staff, by Baza Group.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
