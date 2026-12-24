import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GemLab OS",
  description: "GemLab OS: certificate software for gem and jewellery laboratories, by Baza Group.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
