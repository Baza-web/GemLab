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

Automated test suites (Jest) are not yet written — the above was a manual
smoke test to validate the foundation before building on it. Writing
automated tests for auth + tenancy + Super Admin endpoints is the
immediate next step, ahead of starting Phase 2.

### Next up
- [ ] Automated test suite for Phase 1 (auth, tenancy guard, Super Admin
      laboratory endpoints, cross-tenant isolation scenario #18).
- [ ] CI workflow (lint, typecheck, test, migration dry-run).
- [ ] Begin Phase 2: sample intake, chain of custody, gemstone/jewellery
      registration, customer management.

### Not started
Phases 2–10 per `docs/roadmap.md`.

## Environments

| Environment | Status |
|---|---|
| development (local Docker Compose) | compose file written; verified working against a local PostgreSQL 16 instance this session |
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
