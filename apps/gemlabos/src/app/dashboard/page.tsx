"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileCheck2, FileClock, Gem, PackageSearch, Sparkles, Users } from "lucide-react";
import {
  ApiError,
  fetchCertificateAllowance,
  fetchCertificates,
  fetchCustomers,
  fetchGemstones,
  fetchJewelleryItems,
  fetchSamples,
} from "../../lib/api";
import { CERTIFICATE_TYPE_LABELS, certificateBadgeClass, type Certificate, type CertificateAllowance } from "../../lib/types";

import { AllowanceNote } from "./AllowanceNote";

interface Stats {
  samples: number;
  gemstones: number;
  jewellery: number;
  customers: number;
  certificatesIssued: number;
  certificatesDraft: number;
}

function StatSkeleton() {
  return (
    <div className="gl-stat-card">
      <div className="gl-skeleton" style={{ width: 36, height: 36, marginBottom: "0.9rem" }} />
      <div className="gl-skeleton" style={{ width: 56, height: 28, marginBottom: "0.5rem" }} />
      <div className="gl-skeleton" style={{ width: 90, height: 14 }} />
    </div>
  );
}

export default function DashboardHomePage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [recent, setRecent] = useState<Certificate[]>([]);
  const [allowance, setAllowance] = useState<CertificateAllowance | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Only a notice; people without certificate:read simply do not see it.
    fetchCertificateAllowance().then(setAllowance, () => undefined);
    Promise.all([fetchSamples(), fetchGemstones(), fetchJewelleryItems(), fetchCustomers(), fetchCertificates()])
      .then(([samples, gemstones, jewellery, customers, certificates]) => {
        setStats({
          samples: samples.length,
          gemstones: gemstones.length,
          jewellery: jewellery.length,
          customers: customers.length,
          certificatesIssued: certificates.filter((c) => c.status === "ISSUED" || c.status === "AMENDED").length,
          certificatesDraft: certificates.filter((c) => c.status === "DRAFT").length,
        });
        setRecent(certificates.slice(0, 5));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load dashboard data"));
  }, []);

  const cards = [
    { key: "samples", label: "Samples", icon: PackageSearch, value: stats?.samples, href: "/dashboard/samples" },
    { key: "gemstones", label: "Gemstones", icon: Gem, value: stats?.gemstones, href: "/dashboard/gemstones" },
    { key: "jewellery", label: "Jewellery items", icon: Sparkles, value: stats?.jewellery, href: "/dashboard/jewellery" },
    { key: "customers", label: "Customers", icon: Users, value: stats?.customers, href: "/dashboard/customers" },
    {
      key: "issued",
      label: "Certificates issued",
      icon: FileCheck2,
      value: stats?.certificatesIssued,
      href: "/dashboard/certificates",
    },
    {
      key: "draft",
      label: "Certificate drafts",
      icon: FileClock,
      value: stats?.certificatesDraft,
      href: "/dashboard/certificates",
    },
  ];

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Welcome back</h1>
          <p className="gl-page-subtitle">Here&rsquo;s what&rsquo;s happening across your laboratory today.</p>
        </div>
      </div>

      {error && <p className="gl-error">{error}</p>}

      <div className="gl-stat-grid">
        {stats
          ? cards.map((card) => {
              const Icon = card.icon;
              return (
                <Link key={card.key} href={card.href} className="gl-stat-card" style={{ textDecoration: "none" }}>
                  <div className="gl-stat-icon">
                    <Icon />
                  </div>
                  <div className="gl-stat-value">{card.value}</div>
                  <div className="gl-stat-label">{card.label}</div>
                </Link>
              );
            })
          : Array.from({ length: 6 }).map((_, i) => <StatSkeleton key={i} />)}
      </div>

      {allowance && <AllowanceNote allowance={allowance} />}

      <div className="gl-card">
        <h2 className="gl-card-title">
          <FileCheck2 />
          Recent certificates
        </h2>

        {recent.length === 0 ? (
          <div className="gl-empty">
            <FileCheck2 />
            <p className="gl-empty-title">No certificates yet</p>
            <p className="gl-empty-sub">
              Head to <Link href="/dashboard/certificates">Issue Certificates</Link> to create your first one.
            </p>
          </div>
        ) : (
          <div className="gl-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Certificate #</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((c) => (
                  <tr key={c.id}>
                    <td>{CERTIFICATE_TYPE_LABELS[c.type]}</td>
                    <td>{c.certificateNumber ?? "—"}</td>
                    <td>
                      <span className={certificateBadgeClass(c.status)}>{c.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
