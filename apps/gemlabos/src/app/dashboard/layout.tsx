"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { clearToken, fetchMyLaboratory, getToken } from "../../lib/api";
import type { Laboratory } from "../../lib/types";

const TABS: Array<{ href: string; label: string }> = [
  { href: "/dashboard/samples", label: "Samples" },
  { href: "/dashboard/gemstones", label: "Gemstones" },
  { href: "/dashboard/jewellery", label: "Jewellery" },
  { href: "/dashboard/customers", label: "Customers" },
  { href: "/dashboard/certificates", label: "Issue Certificates" },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [laboratory, setLaboratory] = useState<Laboratory | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    fetchMyLaboratory()
      .then((lab) => {
        setLaboratory(lab);
        setReady(true);
      })
      .catch(() => {
        clearToken();
        router.replace("/login");
      });
  }, [router]);

  function handleSignOut() {
    clearToken();
    router.replace("/login");
  }

  if (!ready) {
    return null;
  }

  return (
    <div style={laboratory?.primaryColor ? ({ "--gl-accent": laboratory.primaryColor } as React.CSSProperties) : undefined}>
      <header className="gl-shell-header">
        <div className="gl-brand">
          {laboratory?.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- arbitrary S3 URL, no next/image remote-pattern config for it
            <img src={laboratory.logoUrl} alt={`${laboratory.name} logo`} />
          )}
          <span>{laboratory?.name ?? "GemlabOS"}</span>
        </div>
        <button className="gl-button-secondary" onClick={handleSignOut}>
          Sign out
        </button>
      </header>
      <nav className="gl-nav">
        {TABS.map((tab) => (
          <Link key={tab.href} href={tab.href} className={pathname?.startsWith(tab.href) ? "active" : ""}>
            {tab.label}
          </Link>
        ))}
      </nav>
      <main className="gl-main">{children}</main>
    </div>
  );
}
