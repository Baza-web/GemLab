"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Calendar, Printer, QrCode as QrCodeIcon, ScanLine, TrendingUp } from "lucide-react";
import { ApiError, fetchCertificateVerificationStats } from "../../../../lib/api";
import {
  CERTIFICATE_TYPE_LABELS,
  certificateBadgeClass,
  type CertificateVerificationStats,
} from "../../../../lib/types";
import { QrCode } from "../../certificates/QrCode";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

function formatDate(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function QrDetailPage() {
  const params = useParams<{ id: string }>();
  const [stats, setStats] = useState<CertificateVerificationStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCertificateVerificationStats(params.id)
      .then(setStats)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load QR details"))
      .finally(() => setLoading(false));
  }, [params.id]);

  if (loading) {
    return (
      <div>
        <div className="gl-skeleton" style={{ height: 32, width: 240, marginBottom: "1rem" }} />
        <div className="gl-skeleton" style={{ height: 320 }} />
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div>
        <Link href="/dashboard/qr-management" className="gl-button-secondary gl-button-sm">
          <ArrowLeft />
          Back to QR Management
        </Link>
        <p className="gl-error" style={{ marginTop: "1rem" }}>
          {error ?? "Certificate not found"}
        </p>
      </div>
    );
  }

  const { certificate, totalScans, last7DaysScans, events } = stats;
  const verifyUrl = certificate.qrIdentifier
    ? `${SITE_URL}/verify/qr/${certificate.qrIdentifier.qrCode}`
    : null;

  return (
    <div>
      <div className="gl-page-header" data-print-hide="true">
        <div>
          <Link
            href="/dashboard/qr-management"
            className="gl-button-secondary gl-button-sm"
            style={{ marginBottom: "0.75rem" }}
          >
            <ArrowLeft />
            Back to QR Management
          </Link>
          <h1 className="gl-page-title">{certificate.certificateNumber ?? "QR code"}</h1>
          <p className="gl-page-subtitle">{CERTIFICATE_TYPE_LABELS[certificate.type]}</p>
        </div>
        <button type="button" className="gl-button" onClick={() => window.print()}>
          <Printer />
          Print this QR code
        </button>
      </div>

      <div id="qr-print-area" className="gl-grid">
        <div className="gl-card">
          <h2 className="gl-card-title">
            <QrCodeIcon />
            QR code
          </h2>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "1rem", padding: "1rem 0" }}>
            {verifyUrl ? (
              <>
                <div className="gl-cert-qr-wrap">
                  <QrCode value={verifyUrl} size={220} />
                </div>
                <div style={{ textAlign: "center" }}>
                  <p style={{ fontWeight: 700, marginBottom: "0.25rem" }}>
                    {certificate.certificateNumber ?? "Not yet issued"}
                  </p>
                  <span className={certificateBadgeClass(certificate.status)}>{certificate.status}</span>
                </div>
                <div className="gl-verify-link">
                  <a href={verifyUrl} target="_blank" rel="noreferrer">
                    {verifyUrl}
                  </a>
                </div>
              </>
            ) : (
              <p className="gl-empty-sub">This certificate has not been issued yet, so it has no QR code.</p>
            )}
          </div>
        </div>

        <div data-print-hide="true">
          <div className="gl-stat-grid">
            <div className="gl-stat-card">
              <div className="gl-stat-icon">
                <ScanLine />
              </div>
              <div className="gl-stat-value">{totalScans}</div>
              <div className="gl-stat-label">Total scans</div>
            </div>
            <div className="gl-stat-card">
              <div className="gl-stat-icon">
                <TrendingUp />
              </div>
              <div className="gl-stat-value">{last7DaysScans}</div>
              <div className="gl-stat-label">Last 7 days</div>
            </div>
            <div className="gl-stat-card">
              <div className="gl-stat-icon">
                <Calendar />
              </div>
              <div className="gl-stat-value" style={{ fontSize: "1.1rem" }}>
                {certificate.issuedAt ? new Date(certificate.issuedAt).toLocaleDateString() : "—"}
              </div>
              <div className="gl-stat-label">Issued date</div>
            </div>
          </div>

          <div className="gl-card" style={{ marginTop: "1.5rem" }}>
            <h2 className="gl-card-title">
              <ScanLine />
              Recent scans
            </h2>

            {events.length === 0 ? (
              <div className="gl-empty">
                <ScanLine />
                <p className="gl-empty-title">No scans recorded yet</p>
                <p className="gl-empty-sub">
                  Scans appear here the moment someone looks this certificate up with the QR code or certificate
                  number.
                </p>
              </div>
            ) : (
              <div className="gl-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Date &amp; time</th>
                      <th>Lookup</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((event) => (
                      <tr key={event.id}>
                        <td>{formatDate(event.createdAt)}</td>
                        <td>{event.lookupType === "QR_CODE" ? "QR code" : "Certificate number"}</td>
                        <td>{event.resultStatus}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
