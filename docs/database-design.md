# Database Design (Phase 1 scope + forward map)

Full normalized schema lives in `apps/api/prisma/schema.prisma` (source of
truth). This document explains the entity groups and the relationships that
matter for correctness, and marks what Phase 1 actually implements vs. what
is modeled here for later phases.

## Entity groups

### Platform / Tenancy (Phase 1 — implemented)
- `Laboratory` — a tenant. Has plan, status (pending/active/suspended), branding, country, timezone, numbering config.
- `Branch` — belongs to a Laboratory. Optional second scoping level.
- `User` — belongs to a Laboratory (tenant user) OR is a Platform user (Super Admin), never both.
- `Role`, `Permission`, `RolePermission`, `UserRole` — RBAC, scoped per laboratory (a Role is laboratory-owned, except built-in platform roles).
- `Subscription`, `Plan`, `PlanFeature` — plan/feature/limit configuration, editable by Super Admin, never hard-coded in app logic.
- `AuditLog` — append-only, cross-cutting. Every mutation of a tenant-sensitive record writes one.

### Customer & Sample (Phase 2)
- `Customer` — belongs to a Laboratory.
- `Sample` — intake record; unique `sampleId` per laboratory. Not the same identifier space as certificate QR (§8 rule).
- `ChainOfCustodyEvent` — append-only log of every physical movement of a Sample (§9). Never updated, only inserted.

### Gemstone / Jewellery / Testing (Phase 3)
- `Gemstone` — the digital passport root (§20). One row per physical gemstone, persists across many examinations and certificates. **Implemented (Phase 2).**
- `JewelleryItem` **Implemented (Phase 2).**
- `Examination` — one row per examination event; references a `TestingMethodVersion`, never a mutable "current method." Exactly one of `gemstoneId`/`jewelleryItemId` is set (enforced in `ExaminationService`, not the schema — same pattern as `Certificate`). **Implemented (Phase 3 foundation, this session).**
- `TestingMethod`, `TestingMethodVersion` — versioned method library (§18). An Examination stores a FK to the exact version used, immutable thereafter. **Implemented (Phase 3 foundation, this session).**
- `Measurement` — raw reading, FK to Examination. `rawValue` is stored separately from any `derivedValue` + `calculationMethod` (§19). Raw values are never edited after insert; corrections create a new Measurement row with a `supersedesId` back-reference. **Implemented (Phase 3 foundation, this session).**
- `TreatmentFinding`, `OriginOpinion`, `DiamondGrading`, `PearlAssessment`, `PreciousMetalTest` — specialized result tables, each FK'd to an Examination. **Not built yet** — a later Phase 3 increment, config-gated per laboratory (docs/module-plan.md).

### Equipment & Quality (Phase 6)
- `Equipment`, `CalibrationRecord`
- `Sop`, `Audit`, `Nonconformity`, `CorrectiveAction`, `CompetencyRecord`, `ProficiencyTest`

### Certificates & QR (MVP pulled forward this session — see docs/certificate-engine.md)
- `Certificate` — immutable once issued. Status enum: DRAFT, PENDING_APPROVAL, ISSUED, AMENDED, SUPERSEDED, REVOKED, CANCELLED (the MVP only ever sets DRAFT/ISSUED/REVOKED; the rest are reserved so Phase 4/5's ApprovalModule/amendment flow doesn't need a schema migration). `type` is one of 5 fixed `CertificateType` values; type-specific fields live in a `data` Json column (direct-entry form, not examination-sourced — Phase 3 doesn't exist yet).
- `QrIdentifier` — **one-to-one, immutable, with `Certificate`**, created only at issuance (not at preview). Unique constraint on `certificateId` and on the public `qrCode` value. See `docs/qr-verification.md` for the full rule set. **Implemented in the MVP.**
- `VerificationEvent` — append-only log of every public lookup (for analytics + abuse detection), never exposes customer/financial data. **Implemented in the MVP.**
- `CertificateStyle` — a laboratory's own certificate design: name (unique per laboratory), certificate type, notes, and who confirmed when that the design is the laboratory's own. How many a laboratory may have in use comes from `Plan.maxTemplates` (10 without a plan), counted under a row lock.
- `CertificateStyleVersion` — `(styleId, version)` unique. Status REQUESTED → DRAFT → WAITING_FOR_LAB → APPROVED → RETIRED, the design as JSON, and a `revision` that every save raises, so nobody overwrites another window's work and a laboratory approves exactly what it saw. There is at most one version in progress and one approved version per style; every change of status happens under a row lock on the style.
- `CertificateStyleFile` — a sample, artwork, logo or painted PDF page of a style, pointing at a private `Document` (category CERTIFICATE_STYLE).
- `CertificateStyleUse` — the style version a certificate was issued in, with a JSON copy of every printed detail. `(certificateId, styleVersionId)` unique, never updated. A style version that a certificate was issued in cannot be deleted on its own; both go together only when the whole laboratory is deleted.
- `CertificateVersion` — every amendment/supersession creates a new version row; the original is never edited in place (§28). **Not built yet** (no amend flow in the MVP).
- `ApprovalRecord` — one row per approval/rejection step in the workflow, FK to Certificate and to the approving User, never deleted. **Not built yet** (no ApprovalModule in the MVP — `certificate:issue` is a direct, single-step action).

### Finance (Phase 7)
- `ServiceCatalogItem`, `Quotation`, `Invoice`, `Payment`, `CreditNote`, `Expense`

### Documents, Tasks, Integrations, AI (Phase 7–8)
- `Document` (storage pointer + version chain), `Task`, `Notification`, `IntegrationConnection`, `AiAssistantQuery` (logged, never authoritative)

## Key integrity rules enforced at the DB layer, not just application code

1. `(laboratoryId, certificateNumber)` unique — no duplicate certificate numbers within a tenant (§23).
2. `QrIdentifier.certificateId` unique, `QrIdentifier.qrCode` globally unique — one certificate, one QR, forever (§24).
3. `Measurement`, `ChainOfCustodyEvent`, `ApprovalRecord`, `AuditLog`, `VerificationEvent` are insert-only from the application's perspective — no `UPDATE`/`DELETE` grants on these tables for the application's runtime DB role; corrections are new rows with a back-reference.
4. Every tenant-owned table has `laboratoryId NOT NULL` with an FK to `Laboratory`, indexed, and (where Phase 1+ turns on RLS) a row-security policy.
5. `Examination.testingMethodVersionId` is NOT NULL and immutable after insert — the exact method version used is permanent history (§18).

## Phase 1 implementation scope

`apps/api/prisma/schema.prisma` Phase 1 migration includes only: Laboratory,
Branch, User, Role, Permission, RolePermission, UserRole, Plan,
PlanFeature, Subscription, AuditLog. Later groups are added module-by-module
in the phases listed in `docs/roadmap.md`, each phase arriving with its own
migration — never one giant upfront migration for tables with no code using
them yet.
