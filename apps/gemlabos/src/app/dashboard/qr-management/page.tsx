"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { QrCode as QrCodeIcon, ScanLine } from "lucide-react";
import { ApiError, fetchCertificates } from "../../../lib/api";
import { CERTIFICATE_TYPE_LABELS, certificateBadgeClass, type Certificate } from "../../../lib/types";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export default function QrManagementPage() {
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCertificates()
      .then((certs) => setCertificates(certs.filter((c) => c.qrIdentifier)))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load QR codes"))
      .finally(() => setLoading(false));
  }, []);

  const totalScans = certificates.reduce((sum, c) => sum + (c.scanCount ?? 0), 0);

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">QR Management</h1>
          <p className="gl-page-subtitle">
            Every issued certificate gets a QR code automatically — track verification scans here.
          </p>
        </div>
      </div>

      {error && <p className="gl-error">{error}</p>}

      <div className="gl-stat-grid" style={{ marginBottom: "1.5rem" }}>
        <div className="gl-stat-card">
          <div className="gl-stat-icon">
            <QrCodeIcon />
          </div>
          <div className="gl-stat-value">{loading ? "—" : certificates.length}</div>
          <div className="gl-stat-label">Certificates with a QR code</div>
        </div>
        <div className="gl-stat-card">
          <div className="gl-stat-icon">
            <ScanLine />
          </div>
          <div className="gl-stat-value">{loading ? "—" : totalScans}</div>
          <div className="gl-stat-label">Total verification scans</div>
        </div>
      </div>

      <div className="gl-card">
        <h2 className="gl-card-title">
          <QrCodeIcon />
          Certificate QR codes
        </h2>

        {loading ? (
          <div className="gl-skeleton" style={{ height: 220 }} />
        ) : certificates.length === 0 ? (
          <div className="gl-empty">
            <QrCodeIcon />
            <p className="gl-empty-title">No QR codes yet</p>
            <p className="gl-empty-sub">
              A QR code is created automatically the moment a certificate is issued — head to{" "}
              <Link href="/dashboard/certificates">Issue Certificates</Link> to issue your first one.
            </p>
          </div>
        ) : (
          <div className="gl-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Certificate #</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Verify URL</th>
                  <th>Scans</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {certificates.map((c) => {
                  const verifyUrl = `${SITE_URL}/verify/qr/${c.qrIdentifier!.qrCode}`;
                  return (
                    <tr key={c.id}>
                      <td>{c.certificateNumber ?? "—"}</td>
                      <td>{CERTIFICATE_TYPE_LABELS[c.type]}</td>
                      <td>
                        <span className={certificateBadgeClass(c.status)}>{c.status}</span>
                      </td>
                      <td style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {verifyUrl}
                      </td>
                      <td>{c.scanCount ?? 0}</td>
                      <td>
                        <Link href={`/dashboard/qr-management/${c.id}`} className="gl-button-secondary gl-button-sm">
                          <QrCodeIcon />
                          View
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
