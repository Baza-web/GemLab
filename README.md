# GEM LABS

The Global Operating System for Gemstone & Jewellery Testing Laboratories.

Platform Owner: **Baza Group**. First laboratory: **Gem Research Lab Ceylon (GRL)**.
Primary domain: `gemlab.baza-boutique.com`.

GEM LABS is an independent, multi-tenant SaaS product — a separate repository,
database, backend, frontend, auth and deployment from Baza ERP (see
`docs/architecture.md` §1); the one sanctioned exception is a narrow,
API-key-scoped Partner API (see `docs/architecture.md` §6) that lets a
trusted external ERP act as an API client against a specific laboratory
tenant's data — still no shared database, no shared auth, no in-process
calls. As of Phase 0 this is auth plumbing and a smoke-test route only; no
partner-facing sample/gemstone/certificate data endpoints exist yet.

## Status

Phase 1 (Foundation) is in progress. See `PROGRESS.md` for the live status
and `docs/roadmap.md` for the full phase plan.

## Repository layout

```
apps/
  api/        NestJS backend (modular monolith) — see docs/architecture.md
  web/        Next.js frontend — tenant app, Super Admin console, public
              verification site (verification site lands in Phase 5)
packages/
  shared/     Shared TypeScript types/DTOs used by both apps
docs/         Architecture, database design, security, roadmap, etc.
```

## Local development

Requires Node 20+, pnpm, and Docker (for Postgres/Redis/MinIO).

```bash
cp .env.example .env            # fill in local values
docker compose up -d            # Postgres, Redis, MinIO
pnpm install
pnpm --filter @gemlab/api prisma:migrate:dev
pnpm --filter @gemlab/api prisma:seed
pnpm dev:api                    # http://localhost:4000/api/v1/health
pnpm dev:web                    # http://localhost:3000
```

The seed script creates:
- a Baza Group platform (Super Admin) user
- the Gem Research Lab Ceylon tenant, its Head Office branch, built-in roles,
  and an initial Owner user

Credentials are printed to the console after seeding — change them
immediately outside of local development.

## Production deployment

See [`DEPLOY.md`](DEPLOY.md): a step-by-step guide for installing GEM LABS
with `docker-compose.prod.yml` (next to the Baza ERP on a shared server, or
on a server of its own), creating the first accounts, updating, rolling
back, backups and restores.

## Documentation

Start with `docs/architecture.md`, then `docs/roadmap.md` for phase
sequencing. Each major subsystem has its own design doc under `docs/`
(tenant isolation, database design, permission matrix, API architecture,
certificate engine, QR/verification, security plan, module plan).
