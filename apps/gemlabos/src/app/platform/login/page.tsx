"use client";

import { useRouter } from "next/navigation";
import { PlatformSignIn } from "../PlatformSignIn";
import "../platform.css";

export default function PlatformLoginPage() {
  const router = useRouter();
  return (
    <main className="pf-login">
      <PlatformSignIn onSignedIn={() => router.replace("/platform/styles")}>
        <h1 style={{ margin: "0 0 0.2rem", fontSize: "1.35rem" }}>Platform owner</h1>
        <p style={{ color: "var(--gl-fg-muted)", fontSize: "0.85rem", margin: "0 0 1.5rem" }}>
          For the people who run GemLab OS. Laboratories sign in at <a href="/login">the staff sign-in</a>.
        </p>
      </PlatformSignIn>
    </main>
  );
}
