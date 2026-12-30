import type { Metadata } from "next";
import { GemLabLogo } from "../components/logo";

export const metadata: Metadata = { title: "Page not found | GemLab OS" };

export default function NotFound() {
  return (
    <main className="gl-login-alone">
      <div className="gl-login-card">
        <div className="gl-login-logo">
          <GemLabLogo size={46} />
        </div>
        <h1>We can’t find that page</h1>
        <p className="gl-login-lead">The address may be old or mistyped, or the record may have been removed.</p>
        {/* A plain link: signed in it opens the dashboard, otherwise the sign-in page. */}
        <a href="/dashboard" className="gl-button" style={{ width: "100%" }}>
          Go to GemLab OS
        </a>
      </div>
    </main>
  );
}
