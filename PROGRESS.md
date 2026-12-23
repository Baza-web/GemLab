# GEM LABS — Live Development Progress Report

Platform Owner: Baza Group. First tenant: Gem Research Lab Ceylon (GRL).
This file is updated as work lands — it reflects what is actually built and
tested, not what is planned (planning lives in `docs/roadmap.md`).

## Status: Phase 1 — Foundation (core scaffold built, tests pending)

### Done
- [x] Planning docs written: architecture, database design, tenant isolation
      strategy, permission matrix, API architecture, certificate engine
      architecture, QR/verification architecture, security plan, module
      plan, roadmap.
- [x] Monorepo scaffolded: `apps/api` (NestJS), `apps/web` (Next.js),
      `packages/shared`, pnpm workspaces, Docker Compose (Postgres/Redis/
      MinIO), Dockerfiles for both apps.
- [x] Phase 1 Prisma schema implemented and migrated: Laboratory, Branch,
      User, Role, Permission, RolePermission, UserRole, Plan, PlanFeature,
      Subscription, AuditLog, PlatformUser. Migration
      `20261203084532_phase1_foundation` applied cleanly against a real
      PostgreSQL 16 instance.
- [x] Tenant-aware authentication: separate `PlatformUser` (Super Admin)
      and tenant `User` tables, separate login endpoints
      (`/api/v1/auth/login`, `/api/v1/platform/auth/login`), separate JWT
      secrets and Passport strategies/guards per scope, RBAC permission
      guard (`@RequirePermission`).
- [x] Super Admin shell (API): create laboratory (seeds Head Office
      branch), list laboratories, activate, suspend — all under
      `/api/v1/platform/laboratories`, guarded by `JwtPlatformAuthGuard`.
- [x] Seeded Gem Research Lab Ceylon: Head Office branch, Enterprise
      subscription, all built-in roles, Phase 1 permission grants, and an
      initial Owner user.

### Test evidence (manual smoke test this session, against real Postgres 16)
- `GET /api/v1/health` → 200.
- Tenant login (`owner@grl.lk`) → valid access+refresh token pair with
  correct `scope: "tenant"`, `laboratoryId`, roles, permissions.
- Platform login (`admin@baza-boutique.com`) → valid token pair with
  `scope: "platform"`.
- Wrong password → 401 for both scopes.
- Tenant token against a platform-only route → 401 (cross-scope rejection
  confirmed — a tenant token cannot be replayed as a platform token).
- No token against a platform-only route → 401.
- Super Admin create laboratory → 201, auto-creates Head Office branch,
  status `PENDING`.
- Super Admin activate/suspend → status transitions to `ACTIVE`/`SUSPENDED`.
- Unknown field in request body → 400 (global `ValidationPipe` whitelist
  rejection confirmed).
- Duplicate laboratory name/slug → 409 conflict (unique constraint path
  confirmed).
- `pnpm --filter @gemlab/api build/typecheck`, `pnpm --filter @gemlab/web
  build`, `pnpm --filter @gemlab/shared typecheck` all pass cleanly.

The manual smoke test above has since been superseded by an automated
suite (see below) — kept here as a record of what was verified first.

### Automated test suite (this session)
- Unit: `apps/api/src/auth/guards/permission.guard.spec.ts` — 5 tests,
  covers the `PermissionGuard` allow/deny paths and the metadata key
  contract with `@RequirePermission`.
- E2E (`apps/api/test/app.e2e-spec.ts`, run against real PostgreSQL 16,
  not mocked): 13 tests — health check; platform login success/failure;
  laboratory create/duplicate-conflict/validation-rejection/activate/
  suspend; and a dedicated **cross-tenant isolation** block (acceptance
  scenario #18) that creates two laboratories with a user sharing the
  *same email* in each, and proves: each logs in correctly scoped to its
  own laboratory via `laboratorySlug`, Lab A's password never
  authenticates Lab B's account and vice versa, and a tenant-scoped
  access token is rejected on the Super-Admin-only platform route.
- Run commands: `pnpm --filter @gemlab/api test` (unit),
  `pnpm --filter @gemlab/api test:e2e` (e2e, needs `DATABASE_URL`
  reachable). All 18 tests pass. Verified against both an existing
  migrated database and a completely fresh one (`prisma migrate deploy`
  from zero).
- Fixed a real latent bug found while writing these tests: tenant login
  originally looked up a user by email alone (`findFirst`), which would
  have silently resolved to whichever laboratory happened to match first
  if two tenants ever shared a user email — a tenant-isolation risk, not
  just a UX one. Login now requires an explicit `laboratorySlug` and
  looks the user up by `(laboratoryId, email)`.

### CI
- `.github/workflows/ci.yml`: installs deps, lints (`@gemlab/api` via
  ESLint, `@gemlab/web` via `next lint`), typechecks, builds, checks that
  `schema.prisma` matches the committed migrations (`prisma migrate diff`
  against a scratch shadow database — fails the build on drift instead of
  silently deploying an out-of-date migration), applies migrations to a
  real Postgres 16 service container, then runs the unit and e2e suites.
  The drift-check + migrate-deploy + e2e sequence was manually dry-run
  against a disposable local Postgres cluster this session (not just
  written and assumed to work).

### Research: industry gap analysis (this session)
Researched how established gem labs (GIA, EGL, Gübelin) and the
anti-counterfeiting/LIMS industry handle certificate issuance and
verification, and checked it against our Phase 1 architecture. Findings,
sources, and proposed (not yet committed) roadmap additions are in
`docs/competitive-research.md`. Concrete hardening was folded directly
into `docs/qr-verification.md` ("Hardening & extensions" section): token
design, anti-enumeration rate-limit specifics, a trade/bulk verification
tier, optional digital wallet pass, physical-inscription linkage, and
"verify live, a photo proves nothing" messaging. `docs/module-plan.md`
lists these as proposed additions pending an Owner decision.

### Next up
- [ ] Owner decision: which proposed additions in
      `docs/competitive-research.md` to commit to the roadmap, and when
      (some fit naturally into Phase 4/5, independent of Phase 2/3).

## Status: Phase 2 — Core Laboratory (complete)

### Done
- [x] Customer module (CRM, master spec §32): `Customer` model (Phase 2
      addition to `apps/api/prisma/schema.prisma`, migration
      `20261203090237_phase2_customer`), tenant-scoped CRUD endpoints under
      `/api/v1/customers`, permission-guarded (`customer:read/create/update`,
      granted to Owner/Admin/Manager/Reception/Customer Service per
      `docs/permission-matrix.md`).
- [x] This is the first tenant-scoped *business* module (Phase 1 only had
      auth + Super Admin platform routes), so it establishes the pattern
      every later Phase 2/3 module follows: every service method takes
      `laboratoryId` explicitly from the authenticated JWT (never a
      client-supplied param), and a cross-tenant lookup-by-id returns 404,
      never 403 — confirmed by `apps/api/test/customer.e2e-spec.ts`.

### Test evidence
- `apps/api/test/customer.e2e-spec.ts` (8 tests, real Postgres): unauth
  rejection, required-field validation (fullName or companyName), create,
  list-is-tenant-scoped (Lab B sees an empty list while Lab A's customer
  exists), cross-tenant get/update both return 404, and same-tenant
  get/update succeed.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`): **21/21 passing**
  (13 Phase 1 + 8 Phase 2 Customer).
- `pnpm --filter @gemlab/api build/typecheck/lint` all clean.

- [x] Document storage module (S3-compatible, needed before sample/gemstone
      photo uploads): `Document` model (migration
      `20261203090809_phase2_document`) with a `DocumentCategory` enum, a
      `storageKey` that is **never** echoed to clients (clients get a
      signed URL instead), and an append-friendly previous-version link
      (`previousVersionId`/`supersededBy`) for superseding a file while
      keeping history. `StorageService` (new `@Global` `StorageModule`)
      wraps an S3-compatible store via `@aws-sdk/client-s3` and
      self-provisions its configured bucket on startup
      (`onModuleInit`: `HeadBucketCommand` → `CreateBucketCommand`
      fallback) so a fresh dev/CI store with no bucket pre-created still
      works. Endpoints under `/api/v1/documents`: upload (multipart,
      25 MB limit, memory storage), list (tenant-scoped, optional
      `?category=` filter), get-by-id (returns a short-lived signed
      download URL), all permission-guarded
      (`document:read`/`document:create`).
- [x] Real-infrastructure verification, not mocks: MinIO's image is no
      longer published to Docker Hub (`minio/minio` was removed from Docker
      Hub in 2024); `docker-compose.yml` now points at MinIO's current
      channel, `quay.io/minio/minio`, for real local/production use. GitHub
      Actions `services:` containers can't override a container's command,
      and MinIO needs `server /data` args to run as a server, so CI uses a
      different, verified-working S3-API-compatible mock instead
      (`adobe/s3mock`) purely as a test double for the e2e suite — this
      divergence is documented with a comment in `.github/workflows/ci.yml`
      right at the service definition.

### Test evidence
- `apps/api/test/document.e2e-spec.ts` (9 tests, real Postgres **and** a
  real S3-compatible store, not mocked): unauthenticated upload rejected,
  invalid category rejected, empty file rejected, successful upload never
  echoes `storageKey`, listing is tenant-scoped (Lab B sees an empty list
  while Lab A's document exists), cross-tenant get-by-id returns 404 (not
  403), a signed download URL is issued and **actually downloaded via a
  real HTTP GET**, with the returned bytes checked byte-for-byte against
  what was uploaded, a new upload can link to a `previousVersionId` within
  the same tenant, and linking to another tenant's document id is rejected
  (404).
- Verified the bucket self-provisioning path specifically: started a
  brand-new S3-mock container with no bucket created, pointed the API at
  it, confirmed via the startup log (`Created storage bucket "gemlab-dev"`)
  and a follow-up API call to the store that the bucket now exists — this
  is exactly the situation CI's `s3mock` service container starts from on
  every run.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`): **30/30 passing**
  (13 Phase 1 + 8 Phase 2 Customer + 9 Phase 2 Document).
- `pnpm typecheck`, `pnpm --filter @gemlab/api lint`, `pnpm --filter
  @gemlab/web lint`, `pnpm build` all clean. Migration drift check
  (`prisma migrate diff` against a scratch shadow database, the same
  check CI runs) reports "No difference detected".

- [x] Sample intake + chain of custody (master spec §8-9): `Sample` model
      (`sampleNumber`, e.g. `GRL-S-2026-000001` — a deliberately separate
      identifier space from the certificate QR number minted in Phase 4/5)
      and an append-only `ChainOfCustodyEvent` model (migration
      `20261203091942_phase2_sample_custody`). Sample numbers are
      allocated via an atomic per-laboratory counter
      (`Laboratory.sampleSequence`, incremented with a single
      `UPDATE ... SET sampleSequence = sampleSequence + 1`, which Postgres
      row-locks — concurrent registrations can never collide on the same
      number). Endpoints under `/api/v1/samples`: register
      (`sample:create`), list/get (`sample:read`, tenant-scoped, 404 not
      403 cross-tenant), and `POST /samples/:id/custody-events`
      (`custody:create`) to record a RECEIVED/TRANSFERRED/DISPATCHED/
      RETURNED event — `SampleService` exposes no update or delete path
      for custody events at all, so the history can only ever grow.
      `Sample.status` is a denormalized convenience mirror of the latest
      event for cheap filtering; the authoritative record is the
      `custodyEvents` list itself.

### Test evidence
- `apps/api/test/sample.e2e-spec.ts` (10 tests, real Postgres): unauth
  rejection, required-field validation, registration issues a correctly
  formatted laboratory-scoped sample number, **5 concurrent registrations
  allocate 5 distinct sample numbers with no collision** (proves the
  atomic-counter approach actually holds up under concurrency, not just in
  theory), cross-tenant `customerId` linkage rejected (404), tenant-scoped
  listing, cross-tenant get and cross-tenant custody-event recording both
  return 404 (not 403), invalid event type rejected (400), and an
  **append-only chain-of-custody check**: after recording a RECEIVED then
  a TRANSFERRED event, both events are still present and in order (the
  first was never overwritten), and `Sample.status` reflects the latest
  one.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`): **40/40 passing**
  (13 Phase 1 + 8 Phase 2 Customer + 9 Phase 2 Document + 10 Phase 2
  Sample/Custody).
- `pnpm typecheck`, `pnpm --filter @gemlab/api lint`, `pnpm build` all
  clean. Migration drift check reports "No difference detected".

- [x] Gemstone & Jewellery registration (master spec §10, §16, §20):
      `Gemstone` (the digital passport root, `gemstoneNumber`, e.g.
      `GRL-G-2026-000001`) and `JewelleryItem` (`jewelleryNumber`) models,
      each linked to a `Sample` — one sample can register several items
      (a parcel of loose stones via `quantity > 1`, a matched set via
      `isMatchedSet`, a jewellery piece and its separately-registered
      mounted stones) (migration `20261203092503_phase2_gemstone_jewellery`).
      Both numbers use the same atomic-counter pattern as
      `sampleNumber` (`Laboratory.gemstoneSequence` /
      `jewellerySequence`), each its own separate identifier space. This
      is registration only — full examination/measurement data FKs onto
      these roots once the Phase 3 Testing Engine ships, but the
      identifiers allocated here never change.
- [x] Photo attachment via the Document module (no new upload path): a
      photo is uploaded through the existing `/api/v1/documents` endpoint,
      then linked with `POST /gemstones/:id/photos` or
      `POST /jewellery-items/:id/photos` (`{ documentId }`), which
      validates the document belongs to the same tenant before setting the
      FK. Extracted a shared `DOCUMENT_PUBLIC_SELECT` constant (previously
      a private field on `DocumentService`) so the `photos` relation
      returned by Gemstone/JewelleryItem lookups excludes `storageKey` the
      same way `DocumentService` itself does.

### Test evidence
- `apps/api/test/gemstone.e2e-spec.ts` and `test/jewellery.e2e-spec.ts`
  (9 tests each, real Postgres): unauth rejection, required-field
  validation, cross-tenant `sampleId` linkage rejected (404), successful
  registration returns a correctly formatted passport number, a parcel/
  matched-set registration (`quantity`/`isMatchedSet`) and a default
  `itemType` of `OTHER`, tenant-scoped listing, cross-tenant get returns
  404, photo attachment links an existing Document and never echoes
  `storageKey`, and attaching a document from another tenant is rejected
  (404).
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`): **58/58 passing**
  (13 Phase 1 + 8 Customer + 9 Document + 10 Sample/Custody + 9 Gemstone +
  9 Jewellery).
- `pnpm typecheck`, `pnpm --filter @gemlab/api lint`, `pnpm build` all
  clean. Migration drift check reports "No difference detected".

### Next up
- [x] Owner decision on Phase 2 scope: all four Phase 2 modules in
      `docs/roadmap.md` (Sample intake, Gemstone/Jewellery registration,
      Customer management) are now built. Owner then requested the
      Certificate Engine (an "Issue Certificates" tab, max 5 certificate
      modules, per-type forms, QR generation + verification) pulled
      forward ahead of Phase 3 (Testing Engine) — see the section below.

### Not started
Phase 3 (Testing Engine) and Phases 5–10 per `docs/roadmap.md` (the
Certificate Engine, originally Phase 4, was pulled forward — see below).

## Status: Phase 4 (pulled forward) — Certificate Engine MVP (complete)

Owner decision this session: build certificate issuance now, ahead of
Phase 3, with exactly 5 fixed certificate types, no template editor (fixed
layout per type, branding via `Laboratory.logoUrl`/`primaryColor` only),
and data captured directly on the issuance form rather than waiting on the
not-yet-built Testing Engine. Also introduces the two-domain architecture:
`gemlab.baza-boutique.com` (apps/web, public) and `gemlabos.baza-boutique.com`
(apps/gemlabos, new — internal staff operations).

### Done
- [x] `Certificate` / `QrIdentifier` / `VerificationEvent` schema
      (migration `20261203100931_certificate_engine_mvp`): 5 fixed
      `CertificateType`s (Gemstone Identification, Diamond Grading,
      Colored Stone Origin, Jewellery Appraisal, Pearl Identification),
      `CertificateStatus` (DRAFT → ISSUED, plus AMENDED/SUPERSEDED/
      REVOKED/CANCELLED for future use), a globally-unique
      `certificateNumber` (the public verify URL has no tenant context,
      unlike Sample/Gemstone/Jewellery numbers which are only
      per-laboratory unique), and `Laboratory.certificateSequence` for
      the same atomic-counter numbering pattern as the other modules.
- [x] Opaque QR token design (`apps/api/src/certificate/qr-token.ts`,
      docs/qr-verification.md): 128-bit random, base58-encoded, with a
      positional-weighted check digit so a single mistyped/misread
      character fails fast instead of silently resolving to a different
      certificate. `QrIdentifier` is allocated only at issuance, in the
      same DB transaction as the certificate number — never at draft time.
- [x] `CertificateService`: per-type data validation done manually via
      class-validator/class-transformer against one of 5 type-specific
      DTOs (class-validator decorators can't express "shape depends on a
      sibling field" declaratively); draft → issue flow; retry-on-P2002
      loop as a defensive backstop for the (astronomically unlikely)
      global certificate-number collision case.
- [x] `PublicVerifyModule` (`/api/v1/public/verify/*`) — entirely
      unauthenticated, global (not tenant-scoped), per
      docs/qr-verification.md: lookup by certificate number or QR token,
      derived `VerificationResultStatus` (VALID/AMENDED/SUPERSEDED/
      REVOKED/CANCELLED/NOT_FOUND — DRAFT/PENDING_APPROVAL both map to
      NOT_FOUND since they were never issued), REVOKED/SUPERSEDED
      certificates still return 200 with their real status (never a bare
      404), financial fields (`estimatedValue`/`currency`) redacted from
      `JEWELLERY_APPRAISAL` responses, and a `VerificationEvent` written
      on every lookup (IP hashed, never stored raw) for abuse monitoring.
      A narrow `GET /public/verify/:certificateNumber/photos/:documentId`
      endpoint serves a signed, short-lived photo URL — re-checking on
      every call that the requested document is actually attached as a
      photo to that specific certificate's subject before serving it.
- [x] `apps/gemlabos` — new internal-ops Next.js app
      (gemlabos.baza-boutique.com): tenant login, a dashboard shell
      branded from the lab's own logo/primaryColor (via a new
      `GET /laboratory/me`, guarded only by a valid tenant JWT — no
      specific permission, since any employee may read their own
      employer's branding), and tabs for Samples, Gemstones, Jewellery,
      Customers, and **Issue Certificates**. The Issue Certificates tab:
      pick one of the 5 types, pick the gemstone/jewellery subject, fill
      the type-specific form, save as draft, issue it, and see the
      resulting certificate number plus a client-side-rendered QR code
      (the `qrcode` package — no external QR-image service, keeping the
      platform self-contained) linking to the public verify page.
- [x] Public verification pages in `apps/web`
      (gemlab.baza-boutique.com): `/verify` (manual-entry landing page),
      `/verify/[certificateNumber]`, and `/verify/qr/[token]` — all
      `force-dynamic` and fetched with `cache: "no-store"` on every
      render, per the hard rule that a verification badge must never
      redisplay a cached "VALID" result. Renders the full status set with
      the public-safe subject/certificate summary and photos, plus a
      prominent "a photo proves nothing, verify live" notice on every
      result (docs/qr-verification.md).

### Test evidence
- `apps/api/test/certificate.e2e-spec.ts` (10 tests) and
  `test/public-verify.e2e-spec.ts` (10 tests, real Postgres): draft
  creation and per-type data validation (rejects an unknown/mismatched
  field), issuance allocates a certificate number + QR atomically,
  cross-tenant certificate access returns 404, `/public/verify/*` proves
  an ISSUED certificate VALID without leaking `estimatedValue`/
  `currency`, the same certificate verifies identically by its QR token,
  an unknown certificate number and a QR token that fails its check
  digit both return `NOT_FOUND` (200, not a DB round trip finding
  anything for the latter), a REVOKED certificate still verifies as
  REVOKED (never NOT_FOUND), every lookup (found or not) writes exactly
  one `VerificationEvent` with a hashed (never raw) IP, the new photo
  endpoint serves a signed URL for a photo genuinely attached to that
  certificate's subject and 404s for any other document id or unknown
  certificate number.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`): **81/81 passing**
  (13 Phase 1 + 8 Customer + 9 Document + 10 Sample/Custody + 9 Gemstone
  + 9 Jewellery + 10 Certificate + 10 Public Verify + 3 new
  `/laboratory/me` / photo-endpoint tests folded into the above counts).
- `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build` all clean across
  all 4 workspace packages (`@gemlab/api`, `@gemlab/web`,
  `@gemlab/gemlabos`, `@gemlab/shared`). Migration drift check reports
  "No difference detected".
- Manual browser smoke test (Playwright against the pre-installed
  Chromium, real dev servers on ports 3000/3001/4000, real Postgres +
  S3-mock): logged into GemlabOS as the seeded GRL owner, registered a
  sample and a gemstone, filled and saved a Gemstone Identification
  Report draft, issued it (certificate number allocated: e.g.
  `GRL-2026-000002`), followed the exact QR verification link GemlabOS
  displayed to `apps/web`'s `/verify/qr/:token` page, and confirmed it
  rendered `VALID` with the correct certificate number and the gemstone's
  public-safe details (species/variety/color/weight) — the full golden
  path the Owner asked for, laboratory issuance through to live public
  verification, working end-to-end with no console errors.

### Next up
- [ ] Resume Phase 3 (Testing Engine) per `docs/roadmap.md`.
- [ ] Deferred hardening from docs/qr-verification.md (not silently
      dropped — tracked there and in `docs/module-plan.md`): per-IP rate
      limiting and short-lived NOT_FOUND/VALID caching on
      `/public/verify/*` specifically to blunt enumeration sweeps, the
      partner batch-verification endpoint, digital wallet passes, and
      physical-inscription linkage.
- [ ] A real template editor / multi-version certificate rendering (PDF
      render + digital signature) remains Phase 4/5 scope per the
      Owner's "fixed layout per type, branding only" decision this
      session — docs/certificate-engine.md has the target design.

### Not started
Phases 5–10 per `docs/roadmap.md` (Phase 3 foundation is below).

## Status: Phase 3 — Testing Engine foundation (complete)

Resumed per the "Next up" note above. This increment ships the common
foundation every specialized testing module (Treatment/Origin/Diamond/Pearl/
PreciousMetal) will build on: a versioned testing method library, the
`Examination` event itself, and insert-only `Measurement` recording. The
specialized result tables are deliberately deferred to a later increment
(docs/database-design.md, docs/module-plan.md) — not one giant upfront
migration for tables with no code using them yet (master spec §50).

### Done
- [x] `TestingMethod` / `TestingMethodVersion` — versioned method library
      (master spec §18, migration `20261203122114_phase3_testing_engine_foundation`):
      creating a method auto-creates its version 1; a later version is a new
      row, never an edit to an existing one, so an `Examination` that
      already points at version 1 keeps pointing at version 1 forever even
      after version 2 ships. `laboratoryId + code` is unique per tenant
      (config-gated: a laboratory only has the methods it registered).
- [x] `Examination` — one row per examination event, FK'd to exactly one of
      `Gemstone`/`JewelleryItem` (enforced in `ExaminationService`, not the
      schema — same "exactly one of two FKs" pattern as `Certificate`), and
      to the exact `TestingMethodVersion` used, which is immutable
      thereafter.
- [x] `Measurement` — insert-only (docs/database-design.md rule #3): a
      correction is a new row whose `supersedesId` points back at the
      measurement it corrects; the original `rawValue` is never edited.
- [x] Permission matrix nuance implemented, not just documented
      (docs/permission-matrix.md "Phase 3 additions"): `gemstone:examine` and
      `jewellery:examine` are granted to different roles (Diamond Specialist
      gets only the former; Jewellery Testing Specialist/Precious Metal
      Analyst only the latter). Because one Examination's subject type can
      be either a Gemstone or a JewelleryItem, a single static
      `@RequirePermission` decorator can't express "whichever permission
      matches this request's subject" — so `ExaminationService` checks the
      matching permission dynamically, against the full permission list
      embedded in the tenant JWT, at both Examination-create time and
      Measurement-record time (a correction recorded against an existing
      Examination is a separate call from the one that created it, so both
      need the check, not just the first).
- [x] `apps/api/src/testing/`: `TestingMethodService`/`Controller`
      (`POST /testing-methods`, `POST /testing-methods/:id/versions`,
      `GET /testing-methods`, `GET /testing-methods/:id`) and
      `ExaminationService`/`Controller` (`POST /examinations`,
      `GET /examinations`, `GET /examinations/:id`,
      `POST /examinations/:id/measurements`). No frontend UI yet for this
      module — API-only this increment, verified via e2e tests and a live
      curl smoke test against the seeded GRL tenant.
- [x] Seeded a starter testing method library for GRL: Standard Gemological
      Examination, Refractive Index Test, Spectroscopy (each version 1).

### Test evidence
- `apps/api/test/testing.e2e-spec.ts` (27 tests, real Postgres): auth
  rejection, required-field validation, duplicate method code rejected
  (409), a new version added without mutating version 1's description,
  tenant-scoped listing, cross-tenant get-by-id returns 404 (not 403) for
  both testing methods and examinations, Examination create rejects
  neither-or-both of gemstoneId/jewelleryItemId (400), rejects a
  cross-tenant gemstoneId or testingMethodVersionId (404), a user holding
  only `gemstone:examine` can create/measure a Gemstone examination but is
  rejected (403) doing the same against a JewelleryItem examination (the
  permission-matrix nuance, checked at both create and measurement-record
  time), and the full insert-only correction chain: recording a measurement,
  then a correction via `supersedesId` (original `rawValue` unchanged,
  correction row carries the back-reference), rejecting a `supersedesId`
  that doesn't belong to the examination (404) or is already superseded
  (409), and a chain of two corrections in a row.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`): **110/110 passing**
  (83 pre-existing, including the GRL "Advanced Report" field-alignment
  tests added earlier this session, + 27 new in `testing.e2e-spec.ts`).
- `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build` all clean across all 4
  workspace packages. Migration drift check (`prisma migrate diff` against a
  scratch shadow database, the same check CI runs) reports "No difference
  detected". The new migration was also applied from a completely fresh
  database (`prisma migrate dev` against a newly created Postgres instance,
  all 7 migrations in order) — not just dry-run diffed.
- Live smoke test against the real seeded GRL tenant (not just the e2e
  fixtures): registered a sample and a gemstone via the real API, confirmed
  the seeded method library (`GET /testing-methods`) lists Standard
  Gemological Examination/Refractive Index Test/Spectroscopy, created an
  Examination against the gemstone pinned to the Refractive Index Test's
  version 1, and recorded a Measurement under it — the response correctly
  nests `testingMethodVersion.testingMethod` and the new `measurements`
  array, with no console/server errors.

### Next up
- [ ] Specialized result tables (Treatment/Origin/Diamond/Pearl/
      PreciousMetal findings), each config-gated per laboratory
      (docs/module-plan.md) and FK'd to an Examination.
- [ ] A GemlabOS UI for recording examinations/measurements (this increment
      is API-only — no frontend tab yet, matching how the Certificate Engine
      backend preceded its own GemlabOS tab).
- [ ] Resume Phases 5–10 per `docs/roadmap.md` once Phase 3 is further along.

## Status: Phase 0 (ERP Integration) — Partner API foundation (complete)

Owner-approved, sanctioned exception to "GEM LABS is an independent product/
repo, deliberately not integrated into Baza ERP" (see amended Notes below):
Baza ERP (BazaWeb, developed in its own separate repository) becomes GEM
LABS' first external API *client*, scoped to exactly one laboratory tenant
(Gem Research Lab Ceylon), authenticated with a new, narrowly-scoped
credential type — never shared DB, never shared auth, never an in-process
call. This increment ships **auth plumbing only**: issuing/listing/revoking
a scoped Partner API credential, and one smoke-test route proving the whole
flow authenticates and resolves to the right laboratory. See
`docs/architecture.md` §6 for the full design.

### Done
- [x] `PartnerCredential` schema (migration `20261223043122_phase0_partner_api`):
      `laboratoryId` FK, `name`, `keyPrefix` (clear text, for display/
      lookup), `hashedKey` (argon2id — same mechanism as `User.passwordHash`,
      via the same `argon2` package import), `scopes` (`String[]`, fixed to
      `["partner:ping"]` this phase so a later phase can grant more scopes
      without a migration), `revokedAt` (soft-revoke marker, never a hard
      delete), `createdByUserId` FK, `lastUsedAt`. Indexed on `laboratoryId`
      and `keyPrefix`.
- [x] `apps/api/src/partner-credential/`: tenant-authenticated
      (`JwtTenantAuthGuard` + `PermissionGuard`) `POST`/`GET`/`DELETE
      /api/v1/partner-credentials`, gated by two new permissions,
      `partnerCredential:create` and `partnerCredential:read`, granted only
      to Laboratory Owner/Admin (docs/permission-matrix.md "Phase 0
      additions", `apps/api/prisma/seed.ts`). Issuing returns the raw key
      **exactly once**; it is never persisted or retrievable again. Revoking
      is a soft marker and is idempotent (revoking an already-revoked
      credential succeeds, doesn't error). Cross-tenant revoke-by-id returns
      404, never 403, matching every other tenant-scoped module in this
      codebase. Every issue/revoke writes an `AuditLog` row (`action`:
      `partnerCredential.create` / `partnerCredential.revoke`) — the first
      code in this repository to actually write to the `AuditLog` table
      (it existed in the Phase 1 schema but no module had wired a write
      path to it yet; see "Deviations" below).
- [x] Partner authentication: `PartnerAuthGuard` / a `partner-api-key`
      Passport strategy (`passport-custom`, since this is a static key, not
      a JWT) extracting `Authorization: ApiKey <rawkey>`, narrowing
      candidate rows by `keyPrefix` and argon2-verifying every (non-
      revoked) candidate rather than trusting the prefix alone, and
      attaching a `PartnerAuthContext` (`{ laboratoryId, credentialId,
      scopes, authType: "partner" }`) via a new `@CurrentPartner()`
      decorator mirroring `@CurrentUser()`. `lastUsedAt` updates fire-and-
      forget, never blocking the request.
- [x] `GET /api/v1/partner/me` (`apps/api/src/partner/`) — the only
      partner-facing route this phase. Scope-checked explicitly
      (`partner:ping`), the same dynamic-check pattern `ExaminationService`
      already uses for `gemstone:examine`/`jewellery:examine`, rather than
      a static decorator. Returns `{ laboratoryId, scopes, credentialName }`
      — proof-of-plumbing only, no business data.
- [x] Documentation reconciled across the repo (Owner explicitly requested
      this, not left for later): `README.md`'s "independent... from Baza
      ERP" line now names the bounded exception; `docs/architecture.md`
      gained a new §6; `docs/api-architecture.md`'s "Webhooks &
      integrations" section gained a "Partner API" subsection;
      `docs/permission-matrix.md` gained a "Phase 0 additions" section; and
      this file's Notes section (below) now cross-references the exception
      instead of flatly contradicting it.

### Judgment call: revoked vs. never-existed key error distinction
`docs/api-architecture.md`'s `{ code, message, details? }` error-shape
convention is not actually implemented anywhere in this codebase yet (no
global exception filter exists — confirmed by grep before writing this).
Rather than invent one for this phase alone, a revoked key and a key that
never existed both collapse to the same generic `401 Unauthorized` with
no distinguishing detail, matching how `AuthService`/`PlatformAuthService`
already collapse "no such user" and "wrong password" into one generic
"Invalid credentials" response. Asserted explicitly in
`partner-auth.e2e-spec.ts` ("expired-via-revocation vs never-existed":
both responses are byte-for-byte identical).

### Deviations from the brief
- `AuditLog` wiring has no existing precedent to "follow the same call
  pattern" from: grepped the codebase before writing code and confirmed
  `Laboratory.setStatus` (activate/suspend) does **not** write to
  `AuditLog` despite the model existing since Phase 1 — no module writes
  to it anywhere yet. `PartnerCredentialService` is therefore the first
  code to actually use the table, written directly against its schema
  shape (`actorUserId`, `entityType: "PartnerCredential"`, `entityId`,
  `beforeData`/`afterData`) rather than copying a pattern that doesn't
  exist. Worth a follow-up: either backfill `AuditLog` writes into
  Laboratory activate/suspend too, or accept that Partner API is
  currently the only audited action.
- Revoke (`DELETE /api/v1/partner-credentials/:id`) is gated on
  `partnerCredential:create`, not a third permission — the brief names
  exactly two new permissions to add to the matrix
  (`partnerCredential:create`/`partnerCredential:read`), and issuing vs.
  revoking a credential are the same security-sensitive capability in
  practice (whoever may hand out a key must be able to pull it back).
- Environment: this sandbox has no Docker daemon and no reachable MinIO
  download host, so Postgres 16 was run via the host's existing
  `pg_ctlcluster`/native cluster (not `docker-compose.yml`) and the
  Document module's S3-compatible dependency (needed only to get the
  *pre-existing* Document e2e suite running for the full-suite check,
  untouched by this phase) was satisfied with `s3rver` (a pure-Node
  S3-compatible mock, `npx s3rver`) in place of MinIO/`adobe/s3mock` for
  this session's verification only — not committed as a project
  dependency. `docker-compose.yml` itself was not changed.

### Test evidence
- `apps/api/test/partner-credential.e2e-spec.ts` (13 tests, real Postgres):
  unauthenticated rejection on create/list/revoke, required-field
  validation, issuing returns the raw key exactly once with a sane
  `glpk_...` format/prefix relationship, the list response's sensitive
  fields (`hashedKey`, `rawKey`) are asserted **absent** by key, not just
  "the test passed", tenant-scoped listing (Lab B sees an empty list while
  Lab A's credential exists), cross-tenant revoke-by-id returns 404 (not
  403), the raw key authenticates against `/api/v1/partner/me` before
  revocation and **no longer does after**, revoking twice is idempotent,
  and revoking a never-existed id returns 404.
- `apps/api/test/partner-auth.e2e-spec.ts` (9 tests, real Postgres): no
  `Authorization` header → 401; wrong scheme (`Bearer` instead of
  `ApiKey`) → 401; a tampered key (valid prefix, wrong suffix) → 401; a
  key that never existed → 401; a full cross-tenant isolation block in the
  style of `app.e2e-spec.ts`'s acceptance-scenario-#18 block — Lab A's and
  Lab B's independently issued credentials each resolve their own
  `laboratoryId` and are never interchangeable, and a tenant JWT is
  rejected on the partner-authenticated route; and the revoked-vs-never-
  existed judgment call above, asserted byte-for-byte identical.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`, real Postgres 16 + a real
  S3-compatible store): **132/132 passing** (110 pre-existing + 13 Partner
  Credential + 9 Partner Auth). Unit suite
  (`apps/api/src/auth/guards/permission.guard.spec.ts`): **5/5 passing**,
  unchanged.
- `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build` all clean across all
  4 workspace packages (`@gemlab/api`, `@gemlab/web`, `@gemlab/gemlabos`,
  `@gemlab/shared`). Migration drift check (`prisma migrate diff` against
  the live database) reports "This is an empty migration" (no drift). The
  new migration was also applied from a completely fresh database
  (`prisma migrate deploy`, all 8 migrations in order, zero to current) —
  not just dry-run diffed.
- Live smoke test against the real seeded GRL tenant (not just e2e
  fixtures): logged in as `owner@grl.lk`, issued a real Partner API
  credential named "BazaWeb — Baza Boutique" via a live `curl` call to the
  running dev server, confirmed the list response never includes
  `hashedKey`, called the real `/api/v1/partner/me` route with the raw key
  and got back the correct `laboratoryId`/`scopes`/`credentialName`,
  revoked the credential via a live `DELETE` call, and confirmed the same
  raw key is then rejected with `401 Unauthorized` — the full golden path,
  issuance through revocation, working end-to-end with no console/server
  errors.

### Next up
- [ ] Partner-scoped sample/gemstone/certificate submission endpoints (the
      actual BazaWeb integration payload) are **explicitly deferred** to a
      later phase — not built in Phase 0, by design (auth plumbing only).
- [ ] Additional partner scopes beyond `partner:ping` once there is a real
      endpoint for them to gate.
- [ ] Resume Phases 5–10 per `docs/roadmap.md`.

## Status: QR Management (GemlabOS) (complete)

A dedicated "QR Management" surface inside `apps/gemlabos`, the internal
staff app, surfacing analytics over data that already existed: a
`QrIdentifier` is created automatically, server-side, the moment a
`Certificate` is issued (`docs/qr-verification.md` — never created
manually, never reassigned), and every public verify lookup already wrote
a `VerificationEvent` row. Nothing new is created here — this is a thin
read/analytics layer over that existing data, plus small "View QR" links
from the existing Certificates page.

### Done
- [x] New `GET /api/v1/certificates/:id/verification-events` route
      (`apps/api/src/certificate/certificate.controller.ts`), gated by the
      same `certificate:read` permission as every other certificate read
      route — no new permission invented. Returns the certificate, total
      scan count, scans in the last 7 days, and the most recent 50 scan
      events (`id`, `lookupType`, `resultStatus`, `createdAt` only —
      `VerificationEvent.ipHash`/`userAgent` are never selected; the IP is
      stored hashed for abuse monitoring only per `docs/qr-verification.md`
      and is never a staff-facing field).
- [x] `CertificateService.findAll` now attaches a `scanCount` per
      certificate (one grouped `verificationEvent.groupBy` query, not
      N+1), used by the new QR Management list page.
- [x] `apps/gemlabos` nav: new "QR Management" entry
      (`src/app/dashboard/layout.tsx`), same tier as the existing
      "Issue Certificates" entry — no new RBAC gate invented, relies on
      the API's existing `certificate:read` guard exactly as the
      Certificates page already does.
- [x] `src/app/dashboard/qr-management/page.tsx`: lists every certificate
      that has a QR (i.e. has ever been issued — includes AMENDED/
      REVOKED/SUPERSEDED/CANCELLED, not just currently-ISSUED, since the
      QR keeps resolving for all of those per `docs/qr-verification.md`),
      with certificate number, type, status, verify URL and total scan
      count, linking to a detail page per row.
- [x] `src/app/dashboard/qr-management/[id]/page.tsx`: per-certificate
      detail/analytics page — full-size QR (reusing the existing
      `certificates/QrCode.tsx` component unchanged), verify URL, a
      "Print this QR code" button (`window.print()` plus a new
      `@media print` block in `globals.css` that hides the sidebar/topbar
      and chrome, same simple approach as the BazaWeb feature this is
      modeled on), three stat tiles (Total scans / Last 7 days / Issued
      date), and a "Recent scans" table (timestamp + lookup type + result
      status — deliberately no IP column, raw or hashed).
- [x] `src/app/dashboard/certificates/page.tsx`: each issued certificate
      row now also has a "View QR & scans" link into the new detail page
      — the correct re-reading of the original "create URL/create scan"
      ask: since the QR and verify URL already exist automatically at
      issuance, this is a *view* link, not a creation trigger.
- [x] `apps/gemlabos/src/lib/api.ts` / `types.ts`: `fetchCertificate`,
      `fetchCertificateVerificationStats`, `Certificate.scanCount`,
      `VerificationEventSummary`, `CertificateVerificationStats`.

### Test evidence
- `apps/api/test/certificate.e2e-spec.ts`: 5 new tests (18/18 in this
  file) — `scanCount` is 0 for every certificate before any lookup; the
  verification-events route returns zero stats/no events for a freshly-
  issued certificate; a **real** public `GET /api/v1/public/verify/qr/:code`
  call is counted (`totalScans`/`last7DaysScans` both become 1, the event
  shape is exactly `{id, lookupType, resultStatus, createdAt}` — no
  `ipHash`/`userAgent` field at all) and also bumps `scanCount` on the list
  endpoint; Lab B requesting Lab A's verification-events gets 404 (not
  403), same tenant-isolation convention as every other route in this
  file; an unauthenticated request gets 401.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`, real Postgres 16 + a real
  S3-compatible store): **137/137 passing** (132 pre-existing + 5 new).
  Unit suite: **5/5 passing**, unchanged.
- `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build` all clean across all
  4 workspace packages. No schema change, so no migration was needed for
  this feature (`VerificationEvent`/`QrIdentifier`/`Certificate` already
  existed) — confirmed by inspection, not assumed.
- Live, end-to-end against the real seeded GRL tenant: issued two real
  certificates via the running API, hit the real public verify endpoint
  against one of them, then drove the actual GemlabOS dev server with
  Playwright — logged in as `owner@grl.lk`, confirmed the QR Management
  list page shows the correct per-certificate scan counts and the
  dedicated detail page shows the matching QR image, verify URL, stat
  tiles and a populated "Recent scans" row with no IP column, before and
  after screenshots saved under `.agent-screenshots/` (gitignored, not
  committed).

### Next up
- [ ] Nothing deferred — this was a self-contained, already-scoped
      increment (no new submission/business-logic endpoints were in
      scope).

## Status: Certificate Preview & Print (GemlabOS) (complete)

A "Preview" screen for certificates: fill in the data (already-existing
flow on the Issue Certificates page), click Preview, see it fully
populated with real data, photos and QR, then Print. Per
`docs/certificate-engine.md`'s MVP decision, this is a browser-rendered,
browser-printed document — no server-side PDF rendering, no stored/
archived file, no `CertificateTemplate` model, no template editor; those
stay target design for Phase 4/5.

### Done
- [x] New `GET /api/v1/certificates/:id/preview` route
      (`apps/api/src/certificate/certificate.controller.ts`), gated by the
      existing `certificate:read` permission — no new permission invented.
      Works for a DRAFT certificate as well as an ISSUED one. Returns the
      certificate and its subject (gemstone or jewellery item)'s
      identifying number and photos, each with a fresh signed download
      URL — never a raw storage key (same convention as every other
      `Document` read in this codebase). `CertificateModule` now imports
      `DocumentModule` for this.
- [x] `apps/gemlabos/src/app/dashboard/certificates/preview/[id]/page.tsx`
      + `preview/CertificateDocument.tsx`: a formal, print-first document
      layout — outer bordered frame, laboratory logo + name, EB Garamond
      serif headings paired with Lato body text (a deliberately
      non-web-app, "lab certificate register" typographic choice), a
      two-column fields table driven by the same
      `CERTIFICATE_FIELDS_BY_TYPE` map the create form already uses (so
      Preview can never drift from what the form actually collects),
      subject photos, full-size QR + signature block footer.
  - **`GEMSTONE_IDENTIFICATION`** gets a layout toggle between GRL's two
    original designs — **Sapphire Report** (the base field set) and
    **Advanced Report** (the same base fields plus GRL Rating, rating
    label, appraised value/currency and named signatory) — both reading
    the exact same stored `data`, both ending in a shared **Terms &
    Limitations** section. Owner clarified ("Those 2. And limitation
    color comes for all 3.") that these 2 are the only selectable
    layouts; Terms & Limitations is not a third selectable layout, it's a
    shared closing section with consistent accent-color styling across
    both.
  - The other 4 certificate types each get exactly one fixed layout (no
    layout toggle shown), consistent with `certificate-engine.md`'s
    "fixed layout per certificate type, branding only" MVP decision.
  - A DRAFT certificate (no `QrIdentifier` yet) renders a visibly
    watermarked placeholder QR ("PREVIEW — NOT ISSUED" ribbon, encoding a
    non-resolving sentinel value, never a real verify URL) rather than
    fabricating or reusing a real QR early — docs/qr-verification.md's
    hard rule #1 (a `QrIdentifier` is created only at the ISSUED
    transition) is never bent for display purposes. Once issued, the same
    screen shows the real QR and verify URL.
  - "Print" triggers `window.print()`; new `@media print` rules in
    `globals.css` (A4 portrait `@page`, paper-white background regardless
    of the app's dark theme, app chrome hidden via the same
    `[data-print-hide]` convention the QR Management print view uses).
  - Not a pixel-faithful recreation of GRL's real physical certificates —
    no reference artwork (photo/scan/PDF) was available at build time;
    designed fresh instead, documented as such in
    `docs/certificate-engine.md` so it isn't mistaken for a real recreation.
- [x] A "Preview" link added to every certificate row (DRAFT and ISSUED
      alike) on the existing Issue Certificates page, routing into the new
      screen.

### Test evidence
- `apps/api/test/certificate.e2e-spec.ts`: 6 new tests (24/24 in this
  file) — previews a fresh DRAFT certificate with a real attached photo
  (signed URL present, `qrIdentifier` null, raw `storageKey` never
  returned); previews an already-ISSUED certificate and confirms its real
  `qrIdentifier` is present; previews a jewellery-linked certificate with
  no photos; cross-tenant 404 (not 403); unauthenticated 401.
- Full e2e suite (`apps/api/test/*.e2e-spec.ts`, real Postgres 16 + a real
  S3-compatible store): **143/143 passing** (137 pre-existing + 6 new).
  Unit suite: **5/5 passing**, unchanged.
- `pnpm -r typecheck`, `pnpm -r lint`, `pnpm -r build` all clean across all
  4 workspace packages. No schema change, so no migration was needed.
- Live, end-to-end against the real seeded GRL tenant: uploaded a real
  photo and attached it to a gemstone, drove the actual GemlabOS dev
  server with Playwright — logged in as `owner@grl.lk`, confirmed the
  Sapphire Report and Advanced Report previews of the same certificate
  render identical base data with different layouts (including the photo
  and a real QR/verify URl since that certificate was already issued),
  confirmed a Diamond Grading preview uses its one fixed layout with no
  layout toggle shown, and confirmed a still-DRAFT certificate's preview
  shows the watermarked placeholder QR and "Not yet issued" rather than a
  real QR. Screenshots saved under `.agent-screenshots/` (gitignored, not
  committed): `preview-sapphire-report.png`, `preview-advanced-report.png`,
  `preview-diamond-grading.png`, `preview-draft-watermark.png`.

### Next up
- [ ] The full target pipeline (headless-Chromium server-side PDF
      rendering, `CertificateTemplate`/`CertificateTemplateVersion`,
      visual field-mapping editor, BullMQ render job, signed/archived PDF
      storage) remains Phase 4/5 — **explicitly deferred**, not built in
      this slice, per `docs/certificate-engine.md`.
- [ ] If the Owner provides real reference images of GRL's physical
      certificates, the Sapphire Report / Advanced Report layouts should
      be redone to match them pixel-faithfully, per the long-standing
      intent in `docs/certificate-engine.md`'s "Original GRL designs are
      the reference implementation" note.

## Environments

| Environment | Status |
|---|---|
| development (local Docker Compose) | compose file written; verified working against a local PostgreSQL 16 instance this session |
| CI | GitHub Actions workflow added (`.github/workflows/ci.yml`); runs lint/typecheck/build/migration-drift-check/unit/e2e on every push |
| staging | not provisioned |
| production | not provisioned — **no production deploy without Owner approval (master spec §51)** |

## Test evidence log

No code shipped yet this phase, so no test evidence yet. Per the ground
rules (master spec §50), nothing in this file will be marked "complete"
without an accompanying test run referenced here.

## Notes

- GEM LABS is an independent product/repo — own database, own auth, own
  backend/frontend/deployment — and is not integrated into Baza ERP in the
  sense master spec §3 means (shared database, shared auth, in-process
  calls). The one sanctioned, Owner-approved exception, as of the Phase 0
  (ERP Integration) section above: a narrow Partner API
  (`docs/architecture.md` §6) lets Baza ERP (BazaWeb) authenticate as a
  scoped external API client against exactly one laboratory tenant
  (Gem Research Lab Ceylon), over the same versioned public REST API any
  other integration partner would use. This is additive, not a reversal —
  every other constraint in master spec §3 / `docs/architecture.md` §1
  still holds.
- The repository's required development branch is
  `claude/cool-planck-4jaaas`.
