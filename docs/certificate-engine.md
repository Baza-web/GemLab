# Certificate Engine Architecture

Core product feature (§21–22). Goal: enter examination data once, generate a
visually faithful, laboratory-branded certificate automatically, with zero
duplicate data entry.

## MVP scope (Owner decision, this session — pulled forward ahead of Phase 3)

The full vision below (visual field-mapping editor, versioned templates,
headless-Chromium PDF rendering as a BullMQ background job, the
ApprovalModule workflow) is the long-term design and stays the target for
Phase 4/5. For the first shipped slice, the Owner chose a smaller MVP:

- **Fixed layout per certificate type, branding only.** No visual template
  editor. Each of the 5 certificate types (below) has one well-designed,
  hard-coded layout; a laboratory customizes only its logo, primary color,
  and header/footer text (`Laboratory.logoUrl`/`primaryColor`, already in
  the Phase 1 schema). A full drag-and-drop template editor remains a
  documented future upgrade, not scope for this slice.
- **Direct data entry, not examination-sourced field mapping.** Phase 3
  (Testing Engine: Examination/Measurement) has not been built yet. Each
  certificate type has its **own form set** — the fields staff fill in
  directly at issuance time — rather than auto-mapping from examination
  records. When Phase 3 ships, its data can become an additional, optional
  source for pre-filling these same forms; the form-per-type design doesn't
  need to change, only gain a "pre-fill from examination" convenience.
- **No PDF rendering yet.** This slice issues a `Certificate` row (with its
  `certificateNumber` and `QrIdentifier`, per `docs/qr-verification.md`) and
  serves its data as JSON to the operations app and the public verification
  page. Rendering a signed, archived PDF is deferred to when the full
  pipeline below is built — issuance and verification do not depend on it.
  A browser-rendered, browser-printed **Preview** (GemlabOS, works on a
  DRAFT certificate too) fills this gap in the meantime: it reuses the
  certificate's own `data` JSON and the subject's photos to render one of
  the fixed layouts below and prints via the browser's own print dialog.
  There is no server-side rendering, no stored/archived PDF file, and no
  `CertificateTemplate`/`CertificateTemplateVersion` row behind it — those
  stay target design, not built yet (see "Full target pipeline" below). A
  DRAFT certificate's preview shows a watermarked placeholder QR that does
  not and cannot resolve on the public verify endpoint, never a real
  `QrIdentifier` before issuance (docs/qr-verification.md's hard rule #1).
  For `GEMSTONE_IDENTIFICATION` specifically, Preview offers a choice
  between the two original GRL layouts — **Sapphire Report** and
  **Advanced Report** — both reading the exact same stored `data`, differing
  only in which fields are shown; every other certificate type has exactly
  one fixed preview layout. These layouts were designed fresh for this
  slice (formal bordered frame, EB Garamond/Lato typography, laboratory
  logo + accent color, a shared Terms & Limitations section on both
  Gemstone Identification layouts) — they are **not** a pixel-faithful
  recreation of GRL's real physical certificates, since no reference
  artwork (photo/scan/PDF) was available at build time. If real reference
  images are provided later, these layouts can be redone to match them
  exactly.
- **No ApprovalModule workflow yet.** A certificate goes straight from
  `DRAFT` to `ISSUED` by the user with `certificate:issue` permission. The
  separation-of-duties / independent-review workflow (§27) is deferred to
  Phase 4/5, consistent with `docs/permission-matrix.md`.

## The 5 launch certificate types

Chosen by the Owner as GRL's initial certificate module set (max 5, per
§42-style plan limits):

1. **Gemstone Identification Report** — species/variety/color/cut/treatment
   disclosure for a single stone or parcel. Owner decision (this session):
   extended with GRL's real "Sapphire Report" field set (reference
   number, item description, dimensions, transparency, origin) plus the
   "Advanced Report" fields (GRL Rating %, rating label, appraised value +
   currency, a named/credentialed signatory) folded into this same type
   rather than a separate 6th type — the subject in both reference
   certificates is a loose gemstone. `appraisedValue`/
   `appraisedValueCurrency` are redacted on the public verify endpoint
   (`redact-certificate-data.ts`), same treatment as Jewellery Appraisal's
   `estimatedValue`.
2. **Diamond Grading Report** — the 4Cs (carat/color/clarity/cut),
   measurements, fluorescence.
3. **Colored Stone Origin Report** — origin opinion + confidence level for a
   colored gemstone.
4. **Jewellery Appraisal Certificate** — metal, gross weight, mounted
   gemstone summary, estimated value.
5. **Pearl Identification Report** — pearl type, shape, size, nacre
   quality, treatment disclosure.

Each type is a fixed, named `CertificateType` enum value with its own DTO
(own field set) in `apps/api/src/certificate/dto/`, not a generic
key-value form — so validation is type-safe per certificate type even
though the stored row keeps the type-specific fields in a single `data`
JSON column (simplest schema for 5 fixed, known shapes; revisit only if a
6th type or per-field querying is needed later).

## Full target pipeline (Phase 4/5 — not yet built)

```
Examination/Testing records (already in DB)
        |
        v
Select Certificate Template (laboratory-configured, up to plan limit)
        |
        v
Automatic Field Mapping
   - each template version stores a field map: { fieldKey -> source path }
   - source paths read from Gemstone / Examination / Measurement / Customer
     records — never require re-typing a value already captured upstream
        |
        v
Live Preview (render engine, same renderer used for final PDF, so preview
   === final output, not an approximation)
        |
        v
Technical Review -> Approval (ApprovalModule, §27)
        |
        v
Issue
   - transactional: allocate CertificateNumber + create QrIdentifier
     in the same DB transaction (see docs/qr-verification.md)
        |
        v
Render final PDF -> store in object storage (immutable) -> archive
```

## Template model (target design, Phase 4/5)

- `CertificateTemplate` (laboratory-owned) has many `CertificateTemplateVersion`
  rows. A version carries: background/layout asset reference, field
  positions (x/y/page/font/size), photo slots, QR slot, signature slots,
  page count.
- A **visual field-mapping editor** (apps/gemlabos) lets an Owner/Admin upload
  a design, place/resize fields on a canvas over the background image, bind
  each field to a data source path, and save a new version. Previous
  versions are kept, never overwritten.
- **Original GRL designs are the reference implementation**: Sapphire
  Report, Advanced Report, Terms & Limitations / Certificate Cover. These are
  recreated pixel-faithful (logo, colours, typography, layout, QR position,
  signature areas, footer) as the first `CertificateTemplateVersion` rows —
  not redesigned.
- A `Certificate` row always stores which exact `CertificateTemplateVersion`
  it was rendered with. If the laboratory edits the template later, every
  previously issued certificate still renders/archives from its original
  version (§22, §28).

## Rendering (target design, Phase 4/5)

- HTML/CSS templates compiled to PDF (headless Chromium rendering, consistent
  with the pre-installed browser tooling in this environment) so the "live
  preview" the operator sees in the browser and the final archived PDF come
  from the same rendering code path — no separate "preview renderer" that can
  drift from the "real" one.
- Rendering runs as a background job (BullMQ) so large batch issuance or slow
  renders don't block the request thread; the API returns once the job is
  enqueued and the UI polls/subscribes for completion.

## Numbering

- See `docs/database-design.md` and `docs/qr-verification.md` for the
  transactional numbering + QR issuance contract. Numbering format is
  configurable per laboratory/branch/year (e.g. `GRL-2026-000001`).
- **Manual number (optional).** `POST /certificates/:id/issue` accepts an
  optional `certificateNumber`. Absent or blank keeps the automatic
  sequence above, unchanged. When supplied it is trimmed, upper-cased and
  must match `^[A-Z0-9][A-Z0-9-]{2,31}$` (it is printed, typed by hand and
  used as a URL path segment in `/verify/{certificateNumber}`, so nothing
  that needs URL-encoding) — otherwise `400` with a plain-language
  message. A number already used by any certificate of any laboratory is
  refused with `409` (the number is globally unique because the public
  verify URL carries no tenant); the database unique constraint decides a
  race, and a manual number is never retried with a different value. A
  manual number does **not** consume `Laboratory.certificateSequence`, and
  if one happens to equal the sequence's next value the automatic path
  simply steps past it. The number cannot be changed after issue (the
  write is conditional on the row still being `DRAFT`). It needs the same
  `certificate:issue` permission as issuing — no separate permission —
  and every issue writes a `certificate.issue` `AuditLog` row recording
  the number and whether it was `MANUAL` or `AUTO`. The `QrIdentifier` is
  still minted only by the server at the `ISSUED` transition
  (`docs/qr-verification.md` hard rule #1); a manual number never carries
  a caller-supplied QR token.

## Amendment / revocation

- Issued certificates are immutable rows. The MVP slice supports `ISSUED`
  and `REVOKED` only (a revoked certificate's QR keeps resolving, now
  showing REVOKED, per `docs/qr-verification.md`). Amendment/supersession
  (creating a successor `Certificate` with a `supersedesCertificateId`
  back-reference, its own `ApprovalRecord` trail, §28) is deferred to
  Phase 4/5 alongside the ApprovalModule — the `CertificateStatus` enum
  already reserves `AMENDED`/`SUPERSEDED` values so this doesn't require a
  schema migration later, only new service logic.
