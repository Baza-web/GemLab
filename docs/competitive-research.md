# Competitive & Industry Research — What Real Gem Labs Do

Findings from researching how established gemological laboratories (GIA, EGL,
Gübelin, and the general LIMS/anti-counterfeiting industry) run certificate
issuance, verification, and trust — checked against the Phase 1 architecture
in `docs/qr-verification.md`, `docs/certificate-engine.md`, and
`docs/security-plan.md`. Each finding is sourced; see the end of this file.

## What GEM LABS already matches

- **Server-side re-verification, not QR-as-proof.** GIA's Report Check
  explicitly only confirms "the report matches the GIA database" — it does
  not prove the stone in hand is the one described. This is exactly our
  rule #8 in `docs/qr-verification.md` ("the QR image itself proves
  nothing by itself"). [GIA Report Check]
- **Revoked/invalidated reports stay checkable, for free, with no login.**
  GIA runs a dedicated "invalidated report, no-cost confirmation service."
  Our status model (`VALID | AMENDED | SUPERSEDED | REVOKED | CANCELLED`)
  already covers this — the gap is making the free check the loud, default
  path rather than something buried. [GIA invalidated report service]
- **"Earned" badges must check live, never be a static image.** General
  trust-seal research: a pasted static seal is close to worthless; a real
  one is re-verified on every click and can be withdrawn. This confirms our
  QR/verification design (server-authoritative, always re-read) over any
  design that would let a badge be cached as "valid" once and reused.
  [Trust seal research]

## Gaps worth closing

1. **No trade/bulk verification tier.** GIA's "Report Check Plus" lets
   registered trade professionals look up and export up to 20 reports at
   once, with direct database access rather than one-by-one lookups.
   Insurers, auction houses, and registered dealers doing due diligence at
   volume need this, not just the single-certificate public page. [GIA
   Report Check Plus]
2. **No digital wallet pass.** GIA piloted issuing the digital report via
   QR → app → saved to Apple Wallet in 2024. A wallet pass is a near-zero
   extra cost add-on once a certificate/QR exists, and it's where buyers
   increasingly expect this kind of record to live. [GIA jewelry report
   pilot]
3. **No embeddable "live" verification widget for retailers/marketplaces.**
   Everledger ships a JS widget that retailers embed on product pages,
   parameterized by certificate number, which calls back to the live
   database on each page view. We have a public verify *page*; we don't
   yet have an embeddable *widget* retailers can drop into their own
   listings. [Everledger widget]
4. **No physical-mark linkage.** Top labs laser-inscribe the certificate
   number directly on the stone (girdle, table, or under-table — GIA notes
   under-table placement is hardest to remove without major weight loss).
   This is an orthogonal, non-digital anti-swap control that a QR alone
   doesn't provide. We don't currently have a field for "this physical item
   carries a laser inscription linking it to this certificate." [Laser
   inscription security]
5. **No provenance/chain-of-custody ledger hook.** Gübelin's Provenance
   Proof (built with Everledger) is a free, append-only ledger tracking a
   colored gemstone from mine to retailer, increasingly paired with
   physical tagging (e.g. the Emerald Paternity Test's DNA nanoparticles).
   This is a different thing from a grading certificate — it's sourcing
   history — and is becoming an expectation for high-value colored stones.
   We don't need to build blockchain infrastructure ourselves, but we
   should have a place to store/link an external provenance reference per
   gemstone. [Gübelin Provenance Proof]
6. **No public, standards-consistency disclosure.** The EGL controversy's
   core lesson (per Rapaport/JCK trade coverage) wasn't fraud in the legal
   sense — it was that EGL used GIA's terminology without GIA's
   *standards*, so the same words meant different grades at different
   labs, and resale value collapsed once that gap became visible. The fix
   the trade actually wanted was transparency about methodology, not just
   a "trust us" certificate. We already version `TestingMethod` internally
   (`docs/database-design.md`); the gap is not having any *public-facing*
   summary of a lab's current methodology/standards. [EGL overgrading
   coverage]
7. **No explicit anti-scraping/anti-enumeration spec for the public verify
   endpoint.** Our docs say "rate limiting" but don't specify numbers.
   General API-abuse guidance recommends per-IP rate limits, a short
   (30–60s) cache on negative/lookup results specifically to blunt
   automated enumeration sweeps, and anomaly alerting on scan-pattern
   deviation. [QR/API abuse-prevention guidance]
8. **Forged PDFs/photos are the actual common fraud vector, not cloned
   QRs.** Trade commentary on diamond certificate fraud repeatedly notes
   buyers often only look at a scanned image or PDF of a certificate, not
   the original, and that online copies are the easiest thing to fake. The
   practical fix is procedural/UX, not cryptographic: put a loud,
   consistent "a photo proves nothing — verify at
   gemlab.baza-boutique.com/verify" instruction everywhere a certificate
   can be viewed as an image (the PDF itself, the website, emails).
   [Diamond certificate fraud coverage]

## Recommended additions to the roadmap (proposed, not yet committed)

These are design proposals, not scope decisions — see `PROGRESS.md` for
what's actually been decided/built. Mapped to the existing phase structure
in `docs/roadmap.md`:

- **Phase 5 (QR & Security):** trade/bulk verification API; embeddable
  verification widget; explicit rate-limit + anti-enumeration spec (see
  `docs/qr-verification.md` §"Hardening" below); loud free-check messaging
  on every surface a certificate appears.
- **Phase 4 (Certificate Engine), optional per-plan:** digital wallet pass
  (Apple/Google Wallet) generated alongside the PDF at issuance.
- **Phase 3 (Testing Engine), new optional field:** `physicalInscription`
  metadata on Gemstone/Examination (location, method, image) for labs that
  laser-inscribe stones, cross-referenced to the certificate.
- **Phase 6 (Quality Management):** a public-facing, versioned "Methodology
  & Standards" page per laboratory, generated from the existing
  `TestingMethod`/`TestingMethodVersion` data — turns an internal-only
  record into a trust-building public artifact.
- **New, optional, Enterprise-tier module:** `ProvenanceReferenceModule` —
  stores an external reference (URL/ID) to a third-party provenance ledger
  (e.g. Provenance Proof) per gemstone, for colored-stone labs that want
  sourcing traceability without us building blockchain infrastructure.

## Sources

- [GIA Report Check](https://www.gia.edu/report-check-landing)
- [GIA Report Data Services](https://www.gia.edu/report-data-services)
- [GIA pilots jewelry report (QR → wallet)](https://www.gia.edu/articles/gia-pilots-jewelry-report)
- [GIA — invalidated report, no-cost confirmation service](https://www.gia.edu/articles/invalidated-report-no-cost-confirmation-service)
- [GIA Gem Lab Report Check Plus](https://www.gia.edu/UK-EN/gem-lab-report-check-plus)
- [GIA Gems & Gemology, Summer 2023 — invisible markings / laser inscription](https://gia.edu/gems-gemology/summer-2023-lab-notes-cvd-diamonds-invisible-markings)
- [Diamond laser inscriptions guide](https://rarecarat.com/education/certification/diamond-laser-inscriptions-guide)
- [Rapaport — Gübelin gemstone blockchain goes live](https://rapaport.com/news/gubelin-gemstone-blockchain-goes-live/)
- [Gübelin Gem Lab — Provenance Proof](https://www.gubelingemlab.com/en/provenanceproof)
- [Everledger × Gübelin case study](https://everledger.io/wp-content/uploads/2021/07/case-study-Everledger-and-Gübelin.pdf)
- [Everledger — provenance widget](https://everledger.io/?p=860539)
- [GemSociety — Exposing Diamond Overgrading at EGL Labs](https://www.gemsociety.org/article/exposing-overgrading-at-egl/)
- [JCK — The closing of EGL Intl and its lessons for our business](https://www.jckonline.com/editorial-article/the-closing-of-egl-intl-and-its-lessons-for-our-business/)
- [Rapaport — News Analysis: False Sense of Security](https://rapaport.com/?p=43455)
- [dev.to — QR code security best practices for platforms](https://dev.to/nchgzl/qr-code-security-best-practices-for-platforms-3fn6)
- [Uniqode — QR code security](https://www.uniqode.com/blog/qr-code-security)
