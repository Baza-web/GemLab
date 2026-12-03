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
- [ ] Owner decision on Phase 2 scope: all four Phase 2 modules in
      `docs/roadmap.md` (Sample intake, Gemstone/Jewellery registration,
      Customer management) are now built — Phase 3 (Testing Engine) is
      next per roadmap order.

### Not started
Phases 3–10 per `docs/roadmap.md`.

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

- GEM LABS is an independent product/repo, deliberately not integrated into
  Baza ERP (master spec §3).
- The repository's required development branch is
  `claude/cool-planck-4jaaas`.
