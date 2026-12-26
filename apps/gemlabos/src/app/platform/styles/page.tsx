"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, Palette } from "lucide-react";
import { ApiError } from "../../../lib/api";
import {
  clearPlatformToken,
  fetchPlatformStyles,
  getPlatformToken,
  type PlatformStyleRow,
  type StyleStatus,
} from "../../../lib/certificateStyleApi";
import { CERTIFICATE_TYPE_LABELS } from "../../../lib/types";
import "../platform.css";

/** The newest version decides where a design stands and in which order. */
const GROUPS: Array<{ title: string; statuses: StyleStatus[]; empty?: string }> = [
  { title: "To do", statuses: ["REQUESTED", "DRAFT"], empty: "Nothing to prepare. New requests from laboratories appear here." },
  { title: "Waiting for the laboratory", statuses: ["WAITING_FOR_LAB"] },
  { title: "In use", statuses: ["APPROVED"] },
  { title: "Stopped", statuses: ["RETIRED"] },
];

export default function PlatformStylesPage() {
  const router = useRouter();
  const [styles, setStyles] = useState<PlatformStyleRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getPlatformToken()) {
      router.replace("/platform/login");
      return;
    }
    fetchPlatformStyles()
      .then(setStyles)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) router.replace("/platform/login");
        else setError(err instanceof ApiError ? err.message : "Could not load the designs.");
      });
  }, [router]);

  return (
    <main className="pf-page">
      <header className="pf-bar">
        <h1>
          <Palette aria-hidden />
          Certificate designs
        </h1>
        <button
          type="button"
          className="gl-button-secondary"
          onClick={() => {
            clearPlatformToken();
            router.replace("/platform/login");
          }}
        >
          <LogOut aria-hidden />
          Sign out
        </button>
      </header>
      {error && (
        <p className="gl-error" role="alert">
          {error}
        </p>
      )}
      {!styles && !error && <div className="gl-skeleton" style={{ height: 240 }} />}
      {styles &&
        GROUPS.map((group) => {
          const rows = styles.filter((style) => group.statuses.includes(style.versions[0]?.status));
          if (rows.length === 0 && !group.empty) return null;
          return (
            <section key={group.title} className="gl-card" style={{ marginBottom: "1.25rem" }}>
              <h2 className="gl-card-title">
                {group.title} ({rows.length})
              </h2>
              {rows.length === 0 && <p className="pf-muted">{group.empty}</p>}
              <ul className="pf-rows">
                {rows.map((style) => {
                  const newest = style.versions[0];
                  return (
                    <li key={style.id}>
                      <Link href={`/platform/styles/${style.id}`}>
                        <strong>{style.laboratory.name}</strong>
                        <span>{style.name}</span>
                        <span className="pf-muted">
                          {CERTIFICATE_TYPE_LABELS[style.certificateType]} ·{" "}
                          {newest.changeNote ? "change asked for" : newest.status === "REQUESTED" ? "new" : "last worked on"}{" "}
                          {new Date(newest.updatedAt).toLocaleDateString()}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
    </main>
  );
}
