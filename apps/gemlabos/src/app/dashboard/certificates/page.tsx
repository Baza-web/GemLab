"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, CircleCheck, Clock, Copy, Eye, FileCheck2, FileX2, QrCode as QrCodeIcon, Stamp } from "lucide-react";
import {
  ApiError,
  createCertificateDraft,
  fetchCertificateAllowance,
  fetchCertificates,
  fetchGemstones,
  fetchJewelleryItems,
  issueCertificate,
} from "../../../lib/api";
import {
  CERTIFICATE_FIELDS_BY_TYPE,
  CERTIFICATE_TYPE_LABELS,
  certificateBadgeClass,
  type Certificate,
  type CertificateAllowance,
  type CertificateType,
  type Gemstone,
  type JewelleryItem,
} from "../../../lib/types";
import { AllowanceNote, issuingIsPaused } from "../AllowanceNote";
import { QrCode } from "./QrCode";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const CERTIFICATE_TYPES = Object.keys(CERTIFICATE_TYPE_LABELS) as CertificateType[];

function StatusIcon({ status }: { status: Certificate["status"] }) {
  if (status === "ISSUED" || status === "AMENDED") return <CircleCheck size={13} />;
  if (status === "REVOKED" || status === "SUPERSEDED" || status === "CANCELLED") return <FileX2 size={13} />;
  return <Clock size={13} />;
}

function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access can be denied (e.g. insecure context); the link
      // text itself is still visible and selectable.
    }
  }

  return (
    <button type="button" className="gl-button-secondary gl-button-sm" onClick={handleCopy}>
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

export default function CertificatesPage() {
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [gemstones, setGemstones] = useState<Gemstone[]>([]);
  const [jewelleryItems, setJewelleryItems] = useState<JewelleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [allowance, setAllowance] = useState<CertificateAllowance | null>(null);

  const [type, setType] = useState<CertificateType>("GEMSTONE_IDENTIFICATION");
  const [subjectKind, setSubjectKind] = useState<"gemstone" | "jewellery">("gemstone");
  const [subjectId, setSubjectId] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [issuingId, setIssuingId] = useState<string | null>(null);

  const fieldSpecs = useMemo(() => CERTIFICATE_FIELDS_BY_TYPE[type], [type]);

  async function refresh() {
    const [certs, gems, jewellery, currentAllowance] = await Promise.all([
      fetchCertificates(),
      fetchGemstones(),
      fetchJewelleryItems(),
      // Only a notice: the page still works without it, and the server
      // checks the allowance again when a certificate is issued.
      fetchCertificateAllowance().catch(() => null),
    ]);
    setAllowance(currentAllowance);
    setCertificates(certs);
    setGemstones(gems);
    setJewelleryItems(jewellery);
  }

  useEffect(() => {
    refresh()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load certificates"))
      .finally(() => setLoading(false));
  }, []);

  function handleTypeChange(next: CertificateType) {
    setType(next);
    setFields({});
    if (next === "JEWELLERY_APPRAISAL") {
      setSubjectKind("jewellery");
      setSubjectId("");
    } else {
      setSubjectKind("gemstone");
      setSubjectId("");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const data: Record<string, unknown> = {};
      for (const spec of fieldSpecs) {
        const raw = fields[spec.key];
        if (raw === undefined || raw === "") continue;
        data[spec.key] = spec.type === "number" ? Number(raw) : raw;
      }

      await createCertificateDraft({
        type,
        gemstoneId: subjectKind === "gemstone" ? subjectId : undefined,
        jewelleryItemId: subjectKind === "jewellery" ? subjectId : undefined,
        data,
      });

      setFields({});
      setSubjectId("");
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save certificate draft");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIssue(id: string) {
    setError(null);
    setIssuingId(id);
    try {
      await issueCertificate(id);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to issue certificate");
      // A colleague may have issued the last one: show the allowance as it is now.
      fetchCertificateAllowance().then(setAllowance, () => undefined);
    } finally {
      setIssuingId(null);
    }
  }

  const subjectOptions = subjectKind === "gemstone" ? gemstones : jewelleryItems;
  const allowBothSubjectKinds = type !== "JEWELLERY_APPRAISAL";

  return (
    <div>
      <div className="gl-page-header">
        <div>
          <h1 className="gl-page-title">Issue Certificates</h1>
          <p className="gl-page-subtitle">
            Fill in the type-specific form, save a draft, then issue to allocate a certificate number and QR code.
          </p>
        </div>
      </div>

      {allowance && <AllowanceNote allowance={allowance} />}

      <div className="gl-grid">
        <form onSubmit={handleSubmit} className="gl-card">
          <h2 className="gl-card-title">
            <Stamp />
            New certificate
          </h2>

          <div className="gl-field">
            <label htmlFor="type">Certificate type</label>
            <select id="type" value={type} onChange={(e) => handleTypeChange(e.target.value as CertificateType)}>
              {CERTIFICATE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {CERTIFICATE_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          {allowBothSubjectKinds && (
            <div className="gl-field">
              <label htmlFor="subjectKind">Subject</label>
              <select
                id="subjectKind"
                value={subjectKind}
                onChange={(e) => {
                  setSubjectKind(e.target.value as "gemstone" | "jewellery");
                  setSubjectId("");
                }}
              >
                <option value="gemstone">Gemstone</option>
                <option value="jewellery">Jewellery item</option>
              </select>
            </div>
          )}

          <div className="gl-field">
            <label htmlFor="subjectId">{subjectKind === "gemstone" ? "Gemstone" : "Jewellery item"}</label>
            <select id="subjectId" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
              <option value="" disabled>
                Select…
              </option>
              {subjectOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {"gemstoneNumber" in o
                    ? `${o.gemstoneNumber} — ${o.species}`
                    : `${o.jewelleryNumber} — ${o.description}`}
                </option>
              ))}
            </select>
          </div>

          <div className="gl-fieldset-label">Certificate details</div>

          {fieldSpecs.map((spec) => (
            <div className="gl-field" key={spec.key}>
              <label htmlFor={spec.key}>
                {spec.label}
                {spec.required ? " *" : ""}
              </label>
              <input
                id={spec.key}
                type={spec.type === "number" ? "number" : "text"}
                step={spec.type === "number" ? "0.01" : undefined}
                value={fields[spec.key] ?? ""}
                required={spec.required}
                onChange={(e) => setFields((prev) => ({ ...prev, [spec.key]: e.target.value }))}
              />
            </div>
          ))}

          {error && <p className="gl-error">{error}</p>}

          <button type="submit" className="gl-button" disabled={submitting}>
            {submitting ? "Saving…" : "Save draft"}
          </button>
        </form>

        <div className="gl-card">
          <h2 className="gl-card-title">
            <FileCheck2 />
            Certificates
          </h2>

          {loading ? (
            <div className="gl-skeleton" style={{ height: 220 }} />
          ) : certificates.length === 0 ? (
            <div className="gl-empty">
              <FileCheck2 />
              <p className="gl-empty-title">No certificates yet</p>
              <p className="gl-empty-sub">Fill in the form on the left to create your first draft.</p>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
              {certificates.map((c) => {
                const verifyUrl = c.qrIdentifier ? `${SITE_URL}/verify/qr/${c.qrIdentifier.qrCode}` : null;
                return (
                  <div key={c.id} className="gl-cert-card">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", flexWrap: "wrap" }}>
                        <strong>{CERTIFICATE_TYPE_LABELS[c.type]}</strong>
                        <span className={certificateBadgeClass(c.status)}>
                          <StatusIcon status={c.status} />
                          {c.status}
                        </span>
                      </div>
                      <p style={{ margin: "0.4rem 0", color: "var(--gl-fg-muted)", fontSize: "0.88rem" }}>
                        {c.certificateNumber ?? "Not yet issued"}
                      </p>

                      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.4rem" }}>
                        {c.status === "DRAFT" && (
                          <button
                            className="gl-button gl-button-sm"
                            onClick={() => handleIssue(c.id)}
                            disabled={issuingId === c.id || issuingIsPaused(allowance)}
                          >
                            {issuingId === c.id ? "Issuing…" : "Issue certificate"}
                          </button>
                        )}
                        <Link
                          href={`/dashboard/certificates/preview/${c.id}`}
                          className="gl-button-secondary gl-button-sm"
                        >
                          <Eye />
                          Preview
                        </Link>
                      </div>

                      {verifyUrl && (
                        <div style={{ marginTop: "0.6rem" }}>
                          <div className="gl-verify-link">
                            <a href={verifyUrl} target="_blank" rel="noreferrer">
                              {verifyUrl}
                            </a>
                          </div>
                          <div style={{ marginTop: "0.5rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                            <CopyLinkButton url={verifyUrl} />
                            <Link
                              href={`/dashboard/qr-management/${c.id}`}
                              className="gl-button-secondary gl-button-sm"
                            >
                              <QrCodeIcon />
                              View QR &amp; scans
                            </Link>
                          </div>
                        </div>
                      )}
                    </div>
                    {verifyUrl && (
                      <div className="gl-cert-qr-wrap">
                        <QrCode value={verifyUrl} size={104} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
