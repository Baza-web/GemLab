import Link from "next/link";

export default function DashboardHomePage() {
  return (
    <div className="gl-card">
      <h1 style={{ marginTop: 0 }}>Welcome to GemlabOS</h1>
      <p style={{ color: "var(--gl-fg-muted)" }}>
        Use the tabs above to register samples and gemstones/jewellery, and to{" "}
        <Link href="/dashboard/certificates">issue certificates</Link>.
      </p>
    </div>
  );
}
