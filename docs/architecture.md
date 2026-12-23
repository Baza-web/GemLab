# GEM LABS — System Architecture

Platform Owner: Baza Group
Product: GEM LABS (independent product — not integrated into Baza ERP)
First tenant: Gem Research Lab Ceylon (GRL)

Two public domains, one backend API, deliberately split by audience
(Owner decision, this session):
- **gemlab.baza-boutique.com** — the public frontend: marketing/landing,
  customer portal, and the public certificate verification pages. No
  laboratory-staff login lives here.
- **gemlabos.baza-boutique.com** ("GemlabOS") — the internal operations
  app: laboratory staff and Super Admin log in here to run the lab (sample
  intake, gemstone/jewellery registration, **Issue Certificates**, etc.).
  Nothing on this domain is reachable without a tenant or platform login.

Both are separate Next.js apps talking to the same NestJS API
(`apps/api`), reached at its own host (e.g. `api.baza-boutique.com` or a
reverse-proxied path under one of the two domains — a deployment-time
decision, not an application-code one). `CORS_ORIGINS` on the API lists
both frontend origins explicitly; neither frontend ever talks to the
other's domain directly.

## 1. Shape of the system

GEM LABS is a **modular monolith**, not a microservices system, for phase 1–8. A single
backend process is organized into clearly bounded modules (see §3) with explicit
interfaces between them. Microservices are deferred until there is a measured,
specific reason (e.g. a module needs independent scaling or a different runtime).

Three deployable applications, one shared package, one database at first:

```
apps/
  web/        Next.js (App Router) + TypeScript — gemlab.baza-boutique.com:
              public marketing pages, customer portal, public verification site
  gemlabos/   Next.js (App Router) + TypeScript — gemlabos.baza-boutique.com:
              internal operations app for laboratory staff + Super Admin
              (sample intake, gemstone/jewellery registration, Issue
              Certificates, etc.) — everything behind a tenant/platform login
  api/        NestJS + TypeScript — the modular monolith backend, shared by both
packages/
  shared/     Shared TypeScript types/DTOs/enums used by all three
              (no business logic — just contracts)
```

Independent from Baza ERP:
- own GitHub repository (this one)
- own database (PostgreSQL, own instance/schema)
- own backend, own frontend, own auth, own API
- own file storage bucket(s)
- own deployment pipeline and own backups

Initial deployment may reuse Baza Group's existing VPS, but nothing in the
application may assume co-location with Baza ERP. No shared database, no shared
auth, no direct in-process calls into Baza ERP code.

## 2. Request flow (high level)

```
Browser / Mobile
      |
      +-- gemlab.baza-boutique.com ------ Next.js (apps/web)
      |                                   --- public verification pages (SSR, no auth)
      |                                   --- customer portal (authenticated, customer role, Phase 7)
      |
      +-- gemlabos.baza-boutique.com ---- Next.js (apps/gemlabos)
      |                                   --- tenant operations app (authenticated, tenant role)
      |                                   --- super admin console (authenticated, platform role)
      v
NestJS API (apps/api) --- REST, versioned (/api/v1/...), CORS-allowed for both frontend origins
      |
      +-- AuthModule          (tenant-aware JWT auth, Super Admin auth)
      +-- TenancyModule        (laboratory/branch context, isolation guard)
      +-- LaboratoryModule     (labs, branches, onboarding)
      +-- IdentityModule       (users, roles, permissions)
      +-- CustomerModule       (CRM, customer portal data)
      +-- SampleIntakeModule   (sample registration, chain of custody)
      +-- GemstoneModule       (gemstone records, digital passport)
      +-- JewelleryModule
      +-- TestingModule        (methods library, examinations, measurements)
      +-- TreatmentModule
      +-- OriginModule
      +-- DiamondModule
      +-- PearlModule
      +-- PreciousMetalModule
      +-- EquipmentModule      (instruments, calibration)
      +-- QualityModule        (ISO 17025 support: SOPs, audits, NC/CAPA)
      +-- CertificateModule    (templates, field mapping, rendering, numbering)
      +-- QrVerificationModule (QR issuance, public verification)
      +-- ApprovalModule       (workflow: review -> approval -> issuance)
      +-- FinanceModule        (quotations, invoices, payments, expenses)
      +-- DocumentModule       (file storage abstraction, versioning)
      +-- TaskModule           (queues, automation, notifications)
      +-- AiAssistantModule    (read-only assistant, never authoritative)
      +-- ReportingModule      (BI/analytics, read models)
      +-- SubscriptionModule   (plans, limits, billing)
      +-- SuperAdminModule     (platform owner operations)
      +-- AuditModule          (cross-cutting audit log sink)
      |
      v
PostgreSQL (primary data)   Redis + BullMQ (jobs, queues)   S3-compatible storage (files)
```

Modules communicate through injected services and domain events inside the
process (Nest's event emitter) rather than HTTP, until/unless a module is
split out.

## 3. Module boundaries and ownership

Each module in §2 owns its own tables and exposes a narrow service interface
to other modules. No module reaches into another module's Prisma models
directly — cross-module reads go through the owning module's service. This is
what keeps the monolith splittable later without a rewrite.

## 4. Environments

Three environments, each with its own database, storage bucket, and secrets:

- **development** — local Docker Compose (Postgres, Redis, MinIO for S3-compatible storage)
- **staging** — mirrors production, used for UAT before any tenant-facing release
- **production** — never touched by an untested migration; deploys require Owner approval (§51)

CI runs lint, typecheck, unit tests, and migration dry-runs on every change;
staging deploys are automatic on merge to the default branch, production
deploys are manual/gated.

## 5. Why this stack

See `docs/roadmap.md` for phased delivery and `docs/tenant-isolation.md`,
`docs/security-plan.md`, `docs/certificate-engine.md`, `docs/qr-verification.md`
for the architecture of the platform's hardest requirements.

- **Next.js/TypeScript** — two codebases sharing the same language/conventions:
  `apps/web` for the public site/customer portal/verification pages (SSR for
  fast, SEO-safe public verification), `apps/gemlabos` for the tenant
  operations app and Super Admin console. Splitting by audience/domain keeps
  the public surface's bundle and attack surface independent of the
  authenticated staff tool.
- **NestJS/TypeScript** — structured modules, DI, guards, and interceptors map
  directly onto "configurable modules per tenant" and "enforce isolation on
  every endpoint" requirements.
- **PostgreSQL** — strong relational integrity, transactions, and unique
  constraints are required for certificate numbering and QR permanence; these
  are correctness requirements, not just performance preferences.
- **Prisma** — typed schema/migrations shared conceptually across modules,
  with a single source of truth for the ER model in `docs/database-design.md`.
- **Redis + BullMQ** — background jobs (PDF rendering, notifications,
  calibration alerts, webhook retries).
- **S3-compatible storage** — photographs, instrument readings, signed
  certificate PDFs; MinIO locally, real object storage in staging/production.

## 6. Partner API (external ERP integration)

Owner-approved, narrow, bounded exception to §1's "Independent from Baza
ERP" bullet list — it supersedes only the literal word "integrated" in
that section's summary line. Every other constraint in §1 still holds in
full: still no shared database, no shared auth, no direct in-process calls
between this repository and Baza ERP's. What changes is that Baza ERP
(developed and operated entirely in its own, separate repository) becomes
GEM LABS' first external API *client* — authenticating over the same
versioned public REST API (`/api/v1/...`) any other integration partner
would use, with its own credential type, scoped to exactly one laboratory
tenant (currently Gem Research Lab Ceylon). This is additive to, not a
replacement for, the tenant/platform auth split in §1 and §2: a Partner
API credential is a *third* kind of principal, structurally separate from
both a tenant `User` JWT and a Super Admin `PlatformUser` JWT.

**Phase 0 scope** (this increment): auth plumbing only — issuing/listing/
revoking a scoped credential, and one smoke-test route proving the whole
flow authenticates and resolves to the right laboratory. No partner-facing
sample/gemstone/certificate submission endpoints exist yet; those are a
later, explicitly deferred phase (PROGRESS.md "Next up").

- **`PartnerCredential` model** (`apps/api/prisma/schema.prisma`) —
  belongs to exactly one `Laboratory`. Stores `keyPrefix` (clear text, for
  display/lookup) and `hashedKey` (argon2id, same mechanism as
  `User.passwordHash`) — never the raw key itself, which is returned to
  the issuing tenant user exactly once, at creation time, and can never be
  retrieved again. `scopes` is a `String[]` (fixed to `["partner:ping"]`
  in Phase 0) so later phases can grant additional scopes
  (e.g. `partner:sample:create`) without a schema migration. Revocation
  (`revokedAt`) is a soft marker, never a hard delete, matching this
  repo's append-only/audit convention for security-sensitive records.
- **Issuing/listing/revoking** (`/api/v1/partner-credentials`,
  `apps/api/src/partner-credential/`) is **tenant-authenticated** —
  `JwtTenantAuthGuard` + `PermissionGuard` (`partnerCredential:create`/
  `partnerCredential:read`, Owner/Admin only, docs/permission-matrix.md).
  A partner can never mint or list its own credentials. Cross-tenant
  access to another laboratory's credential id returns 404, never 403,
  matching every other tenant-scoped module in this codebase.
- **`PartnerAuthGuard` / `partner-api-key` strategy**
  (`apps/api/src/auth/partner-api-key.strategy.ts`) — a `passport-custom`
  strategy (not JWT — a static key) that extracts the raw key from
  `Authorization: ApiKey <rawkey>`, narrows candidate `PartnerCredential`
  rows by `keyPrefix`, argon2-verifies the raw key against every
  (non-revoked) candidate rather than assuming the prefix is unique,
  rejects on no-match/revoked, and attaches a `PartnerAuthContext`
  (`{ laboratoryId, credentialId, scopes, authType: "partner" }`) via
  `@CurrentPartner()` — the Partner API's equivalent of `TenantJwtPayload`
  / `@CurrentUser()`, deliberately a distinct shape so the two can never be
  confused by shared code. `lastUsedAt` is updated fire-and-forget; it
  never blocks or fails the authenticated request.
- **Scope checking** — explicit, per-route, via
  `PartnerCredentialService.assertHasScope(...)`, mirroring how
  `ExaminationService` dynamically checks `gemstone:examine`/
  `jewellery:examine` (docs/permission-matrix.md "Phase 3 additions")
  rather than a static decorator — the same pattern this repo already
  uses when a single guard can't express the check declaratively.
- **`GET /api/v1/partner/me`** (`apps/api/src/partner/`) — the only
  partner-facing route in Phase 0. Guarded by `PartnerAuthGuard`, requires
  scope `partner:ping`, returns `{ laboratoryId, scopes, credentialName }`.
  Its only purpose is proving the plumbing works end-to-end; it is
  intentionally trivial and carries no business data.
