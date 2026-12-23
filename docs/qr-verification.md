# Permanent QR & Public Verification Architecture

Mandatory core requirement (§24–26). This document is the authoritative rule
set; the Prisma schema and `CertificateModule`/`QrVerificationModule` code
must match it exactly.

## MVP scope note (Owner decision, this session)

The **Identity model**, **Hard rules**, **Verification statuses**, and
**Public endpoint contract** sections below are implemented as-is in the
Certificate Engine MVP (pulled forward ahead of Phase 3 — see
`docs/certificate-engine.md`). The **Hardening & extensions** section is
the target design; only the token design (opaque token + check digit) and
`VerificationEvent` logging ship in the MVP. Anti-enumeration rate-limiting/
caching, the trade/bulk partner endpoint, the digital wallet pass, and
physical-inscription linkage are explicitly **not yet built** — tracked in
`docs/competitive-research.md` and `docs/module-plan.md` as deferred, not
silently dropped.

## Identity model

```
Certificate (1) ──── (1) QrIdentifier
     |                      |
     | certificateNumber    | qrCode (public, opaque, unguessable)
     | e.g. GRL-2026-000001 | e.g. QR-GRL-000001
                            |
                            v
          https://gemlab.baza-boutique.com/verify/{certificateNumber}
          (or /verify/qr/{qrCode} for scanned lookups)
```

## Hard rules (enforced in schema + service layer, not just UI)

1. A `QrIdentifier` is created **only** at the moment a `Certificate`
   transitions to `ISSUED` — never at preview/draft time. Preview renders use
   a visibly watermarked placeholder QR image that does not resolve on the
   public verification endpoint (checked by a `isPreview` flag the
   verification endpoint rejects).
2. `QrIdentifier.certificateId` has a `UNIQUE` DB constraint — one QR per
   certificate, enforced by the database, not just application logic.
3. `QrIdentifier.qrCode` has a `UNIQUE` DB constraint globally (across all
   tenants) — QR codes are never reused or reassigned, ever, even after
   revocation.
4. Reprinting a certificate re-serves the **same** `QrIdentifier`/PDF; it
   never allocates a new one.
5. A new Certificate (new examination, new report) always gets a brand-new
   `CertificateNumber` and a brand-new `QrIdentifier`, even for the same
   physical Gemstone.
6. Amending a certificate creates a new `CertificateVersion`/successor
   `Certificate`; the **original** QR keeps resolving — it now reports the
   current status (AMENDED/SUPERSEDED/REVOKED) and, where applicable, links
   forward to the superseding certificate. The QR is never deleted or
   redirected to a different gemstone.
7. Revoked and superseded certificates remain publicly verifiable — the
   verification page must clearly show REVOKED/SUPERSEDED, not a 404.
8. The verification server always re-reads the authoritative `Certificate`
   + `QrIdentifier` rows from the database on every lookup. The QR image
   itself (just an encoded URL) proves nothing by itself — it is a pointer,
   not a credential.

## Verification statuses

`VALID | AMENDED | SUPERSEDED | REVOKED | CANCELLED | NOT_FOUND`

## Public endpoint contract (`/api/v1/public/verify/:certificateNumber`)

Returns only:
- certificate number, status, issuing laboratory (public identity/branding)
- gemstone/jewellery public identification summary (variety, weight,
  dimensions, treatment disclosure, as approved for public display)
- approved photograph(s)
- issue date, approval/authorization statement (not personal employee data)

Never returns: customer identity/contact info, pricing/financial data,
internal notes, raw instrument data, employee personal details (§25).

Every lookup (success or not-found) writes a `VerificationEvent` (IP hash,
timestamp, certificate number queried, result) for abuse monitoring —
analytics only, never exposed publicly. These events are surfaced
internally to laboratory staff via GemlabOS's "QR Management" page
(per-certificate total scans, scans in the last 7 days, and a timestamped
log of recent lookups) — the `ipHash` and `userAgent` fields are never
included in that surface either; they remain abuse-monitoring-only, not a
trade/staff-facing feature.

## Digital signature (independent of QR)

Each issued PDF is cryptographically signed at render time (detached
signature + stored hash of the final PDF bytes). The QR answers "does a
certificate with this number exist and what's its status"; the signature
answers "has this exact PDF file been altered since the laboratory issued
it." Both are implemented — neither substitutes for the other (§26).

## Hardening & extensions (informed by industry research — see docs/competitive-research.md)

### Token design

- The QR encodes the **opaque `qrCode` token**, not the human certificate
  number: `/verify/qr/{token}`. Token = cryptographically random, ≥128 bits
  of entropy, encoded (e.g. base32/base58 to stay loupe/scan-friendly),
  with a trailing check digit so a single misread/mistyped character fails
  fast with a clear "check the code" error instead of silently resolving
  to a different certificate.
- The human certificate number stays a separate, valid lookup path
  (`/verify/{certificateNumber}`) for manual entry — this matches how
  GIA/IGI operate (sequential, human-readable report numbers are an
  accepted trade norm) — but is rate-limited more aggressively than QR
  lookups specifically because sequential numbers are enumerable.

### Anti-abuse / anti-enumeration (concrete numbers, not just "rate limit it")

- Per-IP rate limit on `/public/verify/*` (both lookup paths).
- Short-lived (30–60s) cache of lookup results — including NOT_FOUND —
  keyed by the requested identifier, specifically to blunt rapid
  sequential-enumeration sweeps against certificate numbers.
- Anomaly signal (not an automatic block): flag in `VerificationEvent`
  analytics when a single certificate/QR is scanned from many distinct
  geographies/devices in a short window — a plausible sign of a cloned
  physical QR on a counterfeit piece — surfaced to the Super Admin /
  laboratory quality team, not auto-actioned against the public user.
- A client (widget, app) must never cache a "VALID" result and redisplay
  it without re-querying — every render of a verification badge calls the
  live endpoint. A verification badge that doesn't re-check live is
  exactly the "pasted static trust seal" the industry treats as
  worthless.

### Trade / bulk verification (mirrors GIA's "Report Check Plus")

- A separate, authenticated endpoint tier for registered partners
  (insurers, auction houses, registered dealers): `POST
  /api/v1/partner/verify/batch` with a bounded batch size, higher
  per-partner rate limit, full audit log of which partner looked up which
  certificates and when, and optional PDF/CSV export of the public fields.
  Partner credentials are issued per laboratory (a GRL partner cannot
  query a different tenant's certificates — standard tenant scoping, see
  docs/tenant-isolation.md), and `/platform/*` is unaffected.

### Digital wallet pass (optional, follows GIA's 2024 pilot pattern)

- At issuance, alongside the signed PDF render job, optionally enqueue a
  wallet-pass job (Apple Wallet `.pkpass` / Google Wallet) carrying the
  same QR token and the public-safe summary fields. Same immutability
  rule applies: a new certificate version means a new pass, never an
  edited one.

### Physical-mark linkage (optional, for labs that laser-inscribe)

- Optional `physicalInscription` record on a Gemstone/Examination:
  location (girdle / table / under-table), method, and a reference image,
  cross-referenced to the issuing certificate. This is a non-digital
  control — it doesn't require GEM LABS to own inscription equipment,
  only to record that a given stone carries one and which certificate it
  ties to, so an examiner can cross-check a loupe/microscope read against
  the digital record.

### Loud "a photo proves nothing" messaging

- The single most common real-world fraud vector reported in the trade
  press is not a cloned QR — it's a buyer trusting a photo or PDF scan of
  a certificate without checking the live record at all. Every surface
  that can display a certificate as an image (the PDF itself, the public
  verification page, confirmation emails, the customer portal) carries a
  consistent, prominent instruction to verify live at
  `gemlab.baza-boutique.com/verify`, not just a passive QR in the corner.

## White-labeling

`QrIdentifier`/verification URLs are laboratory-brandable (custom
sub-path or domain) while still resolving through the same authoritative
backend record — branding is presentation only, never a second source of
truth.
