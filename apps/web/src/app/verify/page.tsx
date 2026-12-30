"use client";

import { useState } from "react";
import { StoneDrawing } from "./StoneDrawing";

const SAPPHIRE = {
  shape: "cushion",
  dome: false,
  colour: { hue: 229, saturation: 62, light: 42, deep: "#1f1530" },
  ratio: 0.88,
} as const;

export default function VerifyLandingPage() {
  const [value, setValue] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed) {
      // A full page load, not router.push: the router keeps a visited page for
      // 30 seconds, so a second check could show a result from before the
      // certificate was withdrawn.
      window.location.assign(`/verify/${encodeURIComponent(trimmed)}`);
    }
  }

  return (
    <main className="check-start">
      <div className="check-stone">
        <StoneDrawing stone={SAPPHIRE} plain={false} />
        <div>
          <h1>Is your certificate real?</h1>
          <p>Ask the laboratory’s own record.</p>
        </div>
      </div>
      <div className="check-ask">
        <form onSubmit={handleSubmit}>
          <label htmlFor="certificateNumber">Certificate number</label>
          <input
            id="certificateNumber"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. LAB-2026-000001"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            required
          />
          <button type="submit">Check certificate</button>
        </form>
        <p className="check-soft">Or scan the QR code on the certificate with your phone’s camera.</p>
        <p className="check-soft">
          Every check reads the laboratory’s live record. A photo or PDF of a certificate proves nothing by itself.
        </p>
      </div>
    </main>
  );
}
