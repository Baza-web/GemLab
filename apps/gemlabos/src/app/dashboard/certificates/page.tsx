"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  createCertificateDraft,
  fetchCertificates,
  fetchGemstones,
  fetchJewelleryItems,
  issueCertificate,
} from "../../../lib/api";
import {
  CERTIFICATE_FIELDS_BY_TYPE,
  CERTIFICATE_TYPE_LABELS,
  type Certificate,
  type CertificateType,
  type Gemstone,
  type JewelleryItem,
} from "../../../lib/types";
import { QrCode } from "./QrCode";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const CERTIFICATE_TYPES = Object.keys(CERTIFICATE_TYPE_LABELS) as CertificateType[];

function badgeClass(status: Certificate["status"]): string {
  if (status === "ISSUED" || status === "AMENDED") return "gl-badge gl-badge-issued";
  if (status === "REVOKED" || status === "SUPERSEDED" || status === "CANCELLED") return "gl-badge gl-badge-revoked";
  return "gl-badge gl-badge-draft";
}

export default function CertificatesPage() {
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [gemstones, setGemstones] = useState<Gemstone[]>([]);
  const [jewelleryItems, setJewelleryItems] = useState<JewelleryItem[]>([]);

  const [type, setType] = useState<CertificateType>("GEMSTONE_IDENTIFICATION");
  const [subjectKind, setSubjectKind] = useState<"gemstone" | "jewellery">("gemstone");
  const [subjectId, setSubjectId] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [issuingId, setIssuingId] = useState<string | null>(null);

  const fieldSpecs = useMemo(() => CERTIFICATE_FIELDS_BY_TYPE[type], [type]);

  async function refresh() {
    const [certs, gems, jewellery] = await Promise.all([
      fetchCertificates(),
      fetchGemstones(),
      fetchJewelleryItems(),
    ]);
    setCertificates(certs);
    setGemstones(gems);
    setJewelleryItems(jewellery);
  }

  useEffect(() => {
    refresh().catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load certificates"));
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
    } finally {
      setIssuingId(null);
    }
  }

  const subjectOptions = subjectKind === "gemstone" ? gemstones : jewelleryItems;
  const allowBothSubjectKinds = type !== "JEWELLERY_APPRAISAL";

  return (
    <div style={{ display: "grid", gap: "1.5rem", gridTemplateColumns: "1fr 1.5fr" }}>
      <form onSubmit={handleSubmit} className="gl-card">
        <h2 style={{ marginTop: 0 }}>Issue certificate</h2>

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
                {"gemstoneNumber" in o ? `${o.gemstoneNumber} — ${o.species}` : `${o.jewelleryNumber} — ${o.description}`}
              </option>
            ))}
          </select>
        </div>

        <hr style={{ border: "none", borderTop: "1px solid var(--gl-border)", margin: "1rem 0" }} />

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
        <h2 style={{ marginTop: 0 }}>Certificates</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {certificates.map((c) => (
            <div
              key={c.id}
              style={{ border: "1px solid var(--gl-border)", borderRadius: 8, padding: "0.85rem", display: "flex", gap: "1rem" }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <strong>{CERTIFICATE_TYPE_LABELS[c.type]}</strong>
                  <span className={badgeClass(c.status)}>{c.status}</span>
                </div>
                <p style={{ margin: "0.35rem 0", color: "var(--gl-fg-muted)", fontSize: "0.9rem" }}>
                  {c.certificateNumber ?? "Not yet issued"}
                </p>
                {c.status === "DRAFT" && (
                  <button
                    className="gl-button"
                    onClick={() => handleIssue(c.id)}
                    disabled={issuingId === c.id}
                  >
                    {issuingId === c.id ? "Issuing…" : "Issue"}
                  </button>
                )}
                {c.qrIdentifier && (
                  <p style={{ fontSize: "0.85rem", marginTop: "0.5rem" }}>
                    Verify at:{" "}
                    <a href={`${SITE_URL}/verify/qr/${c.qrIdentifier.qrCode}`} target="_blank" rel="noreferrer">
                      {SITE_URL}/verify/qr/{c.qrIdentifier.qrCode}
                    </a>
                  </p>
                )}
              </div>
              {c.qrIdentifier && <QrCode value={`${SITE_URL}/verify/qr/${c.qrIdentifier.qrCode}`} size={110} />}
            </div>
          ))}
          {certificates.length === 0 && <p style={{ color: "var(--gl-fg-muted)" }}>No certificates yet.</p>}
        </div>
      </div>
    </div>
  );
}
