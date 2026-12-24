"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CloudUpload,
  CreditCard,
  FileCheck2,
  Gem,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  PackageSearch,
  QrCode,
  Search,
  Settings,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { clearToken, fetchMyLaboratory, getToken } from "../../lib/api";
import { fetchBilling } from "../../lib/billingApi";
import type { Laboratory } from "../../lib/types";

const BILLING_PATH = "/dashboard/billing";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/dashboard/samples", label: "Samples", icon: PackageSearch, exact: false },
  { href: "/dashboard/gemstones", label: "Gemstones", icon: Gem, exact: false },
  { href: "/dashboard/jewellery", label: "Jewellery", icon: Sparkles, exact: false },
  { href: "/dashboard/customers", label: "Customers", icon: Users, exact: false },
  // Listed before "Issue Certificates" on purpose: the active-item lookup
  // below is a `.find()` over this array using `pathname.startsWith`, so a
  // more specific path (/dashboard/certificates/find) must come first or
  // the broader /dashboard/certificates entry would always win the match.
  { href: "/dashboard/certificates/find", label: "Find & Reprint", icon: Search, exact: false },
  { href: "/dashboard/certificates/issued", label: "Issued Certificates", icon: PackageCheck, exact: false },
  { href: "/dashboard/certificates", label: "Issue Certificates", icon: FileCheck2, exact: false },
  { href: "/dashboard/qr-management", label: "QR Management", icon: QrCode, exact: false },
  { href: "/dashboard/backups", label: "Backups", icon: CloudUpload, exact: false },
  { href: "/dashboard/partner-requests", label: "Partner requests", icon: Inbox, exact: false },
  { href: "/dashboard/partner-access", label: "Partner access", icon: KeyRound, exact: false },
  { href: "/dashboard/settings", label: "Settings", icon: Settings, exact: false },
  { href: BILLING_PATH, label: "Plan and payment", icon: CreditCard, exact: false },
] as const;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [laboratory, setLaboratory] = useState<Laboratory | null>(null);
  const [ready, setReady] = useState(false);
  /** Only an owner who pays by card has anything to see there. */
  const [showBilling, setShowBilling] = useState(false);
  // Phone-width nav drawer — CSS makes the sidebar sticky/always-visible
  // above the 860px breakpoint regardless of this, so it only matters on
  // a narrow screen.
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    fetchMyLaboratory()
      .then((lab) => {
        setLaboratory(lab);
        setReady(true);
        fetchBilling().then(
          (billing) => setShowBilling(billing.enabled && !billing.arranged),
          () => undefined,
        );
      })
      .catch(() => {
        clearToken();
        router.replace("/login");
      });
  }, [router]);

  // A nav click should close the drawer on a phone, not leave it open
  // over the next page.
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const activeItem = useMemo(
    () =>
      NAV_ITEMS.find((item) => (item.exact ? pathname === item.href : pathname?.startsWith(item.href))) ??
      NAV_ITEMS[0],
    [pathname],
  );

  function handleSignOut() {
    clearToken();
    router.replace("/login");
  }

  if (!ready) {
    return (
      <div className="gl-shell">
        <div style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div className="gl-skeleton" style={{ width: 160, height: 36 }} />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`gl-shell${sidebarOpen ? " gl-sidebar-open" : ""}`}
      style={
        laboratory?.primaryColor ? ({ "--gl-accent": laboratory.primaryColor } as React.CSSProperties) : undefined
      }
    >
      <div className="gl-sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />
      <aside className="gl-sidebar">
        <div className="gl-sidebar-brand">
          {laboratory?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- arbitrary S3 URL, no next/image remote-pattern config for it
            <img src={laboratory.logoUrl} alt={`${laboratory.name} logo`} />
          ) : (
            <div className="gl-sidebar-brand-fallback">{laboratory ? initials(laboratory.name) : "GL"}</div>
          )}
          <div className="gl-sidebar-brand-text">
            <div className="gl-sidebar-brand-name">{laboratory?.name ?? "GemLog OS"}</div>
            <div className="gl-sidebar-brand-sub">GemLog OS</div>
          </div>
        </div>

        <nav className="gl-sidebar-nav">
          <div className="gl-nav-section-label">Operations</div>
          {NAV_ITEMS.filter((item) => item.href !== BILLING_PATH || showBilling).map((item) => {
            const Icon = item.icon;
            const isActive = item.href === activeItem.href;
            return (
              <Link key={item.href} href={item.href} className={`gl-nav-item${isActive ? " active" : ""}`}>
                <Icon />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="gl-sidebar-footer">
          <button className="gl-signout" onClick={handleSignOut}>
            <LogOut />
            Sign out
          </button>
        </div>
      </aside>

      <div className="gl-content">
        <header className="gl-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <button
              type="button"
              className="gl-sidebar-toggle"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={sidebarOpen}
            >
              {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <div>
              <div className="gl-topbar-title">{activeItem.label}</div>
              <div className="gl-topbar-sub">{laboratory?.name ?? "GemLog OS"}</div>
            </div>
          </div>
          <div className="gl-badge gl-badge-neutral">{laboratory?.country ?? ""}</div>
        </header>
        <main className="gl-main">{children}</main>
      </div>
    </div>
  );
}
