"use client";

import { useRouter } from "next/navigation";
import { GemLabLogo } from "../../../components/logo";
import { PlatformSignIn } from "../PlatformSignIn";
import "../platform.css";

export default function PlatformLoginPage() {
  const router = useRouter();
  return (
    <main className="pf-login">
      <PlatformSignIn onSignedIn={() => router.replace("/platform/styles")}>
        <div className="gl-login-logo">
          <GemLabLogo size={46} />
        </div>
        <h1 style={{ margin: "0 0 0.2rem", fontSize: "1.35rem" }}>Platform owner</h1>
        <p style={{ color: "var(--gl-fg-muted)", fontSize: "0.85rem", margin: "0 0 1.5rem" }}>
          For the people who run GemLab OS, not for a laboratory’s staff.
        </p>
      </PlatformSignIn>
      <p className="gl-login-help">
        <a href="/login">Laboratory sign-in</a>
      </p>
    </main>
  );
}
