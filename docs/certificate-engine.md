# Certificate Engine Architecture

Core product feature (§21–22). Goal: enter examination data once, generate a
visually faithful, laboratory-branded certificate automatically, with zero
duplicate data entry.

## MVP scope (Owner decision, this session — pulled forward ahead of Phase 3)

The full vision below (visual field-mapping editor, versioned templates,
headless-Chromium PDF rendering as a BullMQ background job, the
ApprovalModule workflow) is the long-term design and stays the target for
Phase 4/5. For the first shipped slice, the Owner chose a smaller MVP:

- **Fixed layout per certificate type, branding only.** (Since replaced: see
  "A laboratory's own certificate style" below.) No visual template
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

## A laboratory's own certificate style (built)

Every laboratory prints its certificates in its own design. It sends what it
prints today (**Settings → Your own certificate design**); the platform owner
turns that into a *certificate style*; the laboratory approves it. After that
staff only enter the stone's details, and preview, print and the Drive copies
show the laboratory's own certificate at its real size.

```
REQUESTED ─► DRAFT ─► WAITING_FOR_LAB ─► APPROVED ─► RETIRED
               ▲              │              │
               └─ change asked for ◄─────────┘ (as a new version; the
                                                present one stays in use)
```

| Step | Who | Where |
|---|---|---|
| Send samples, notes and the ownership tick | laboratory, `laboratory:update` | GemlabOS → Settings |
| Prepare the design | platform owner | GemlabOS → `/platform/styles` |
| Check at true size, approve or ask for a change | laboratory, `laboratory:update` | GemlabOS → Settings |
| Choose it when issuing | staff, `certificate:issue` | Issue Certificates |

**Ownership.** A request is refused without "This is our own laboratory's
design and we may use it." The sentence, the person and the time are stored
with the style and in the audit log. The platform owner has no way to approve
on a laboratory's behalf.

**A style is data, not code.** A version is a page size in millimetres and one
to four pages, each with one background picture and a list of placed elements:
a detail of the certificate, fixed words, stone photo, picture or logo,
signature, QR code. `certificate-style/design.ts` rebuilds it field by field
and refuses anything it does not know. Uploads are JPG, PNG or PDF, recognised
by their contents. Pictures are written again (hidden data such as a photo's
place is dropped) and a PDF page is painted to a picture at 300 dots per inch
in a separate thread with a time limit; no HTML, SVG, script or font from an
upload ever reaches a page. The offered typefaces are open-licence files kept
in this repository (`apps/gemlabos/public/certificate-fonts`, each with its
licence; rebuilt by `pnpm --filter @gemlab/api fonts:build`).

**One place decides the layout.** `certificate-style/style-layout.ts` in the
API works out the lines, sizes and places, using the typefaces' real widths.
The builder, the laboratory's check, the staff preview, the print and the
archived PDF all draw that one result, so they cannot differ.

**Text never runs over and is never cut.** It is printed smaller, down to the
smallest size set for that element, or on more lines where the design allows
it. If it still does not fit, or a letter is not in the typeface, staff are
told beside the field when they save the draft, and `POST
/certificates/:id/issue` refuses with `CERTIFICATE_TEXT_DOES_NOT_FIT`. The
certificate stays a draft and no number is used.

**An issued certificate never changes.** Issuing stores a `CertificateStyleUse`
row: the exact style version and a copy of every printed detail. Reprints are
drawn from that row only. A new version, a stopped style, a renamed laboratory
or an edited stone changes nothing on it. A certificate issued before its
laboratory had a style keeps the layout it had. As everywhere else, a QR code
exists only from `ISSUED`, only a valid certificate carries the signature, and
drafts and revoked certificates are watermarked on every page. (The one thing
taken from the present is the signature *picture*: it is remembered as a
document, and documents are not overwritten.)

**The three GRL layouts** (Sapphire Report, Advanced Report, PVC Card, with
Terms & Limitation) stay hand-coded and belong to GRL alone. Any other
laboratory without a style of its own prints a plain certificate in its own
name.

**AI helper (optional).** With `ANTHROPIC_API_KEY` set, the builder can send
the chosen sample to Claude and gets suggested places back
(`certificate-style-ai.service.ts`). Words on the sample are treated as data,
never as instructions; the answer goes through the same strict check as a
design made by hand, is never saved or sent by itself, and "Undo" removes it.
Without a key the builder says so and everything is placed by hand.

## Template model (original target design)

Built in a simpler form as the certificate style above; kept for the parts
still open, such as filling a design from examination records.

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
