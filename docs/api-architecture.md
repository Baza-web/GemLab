# API Architecture

## Conventions

- REST, versioned under `/api/v1/...`. Breaking changes ship as `/api/v2`,
  old version kept until all clients (including customer portal integrations)
  migrate.
- Two top-level namespaces:
  - `/api/v1/platform/*` — Super Admin only, never tenant-scoped, never
    touches laboratory business tables.
  - `/api/v1/*` — tenant-scoped; every handler runs behind `TenancyGuard`
    (resolves `laboratoryId` from JWT) and `PermissionGuard`
    (`@RequirePermission(...)`).
  - `/api/v1/public/verify/*` — unauthenticated, read-only, heavily
    rate-limited, returns only the public-safe certificate fields (§25).
- Request/response DTOs are defined once in `packages/shared` and imported by
  both `apps/api` (validation) and `apps/web` (typed client), so the frontend
  and backend cannot silently drift.
- Mutations that create legally/scientifically significant records
  (Certificate issuance, QR creation, Examination submission, Approval
  records) are wrapped in a single DB transaction with the relevant unique
  constraints — the API layer never "issues first, numbers later."
- Idempotency keys are required on certificate issuance and payment
  endpoints to make retried requests safe.
- Standard error shape: `{ code, message, details? }`; codes are stable
  strings (`TENANT_NOT_FOUND`, `CERTIFICATE_ALREADY_ISSUED`, ...), not just
  HTTP status, since the frontend and customer portal need to branch on them.

## Rate limiting & abuse protection

- Public verification endpoints: IP + certificate-number based rate limiting,
  logged as `VerificationEvent` rows for monitoring (not for exposing to the
  public).
- Authenticated endpoints: per-user and per-tenant rate limits, configurable
  by subscription plan (Super Admin controlled, §42).

## Webhooks & integrations

- Outbound webhooks (e.g. certificate issued, payment received) are signed
  (HMAC) and logged with delivery status + retry count (§41).
- Inbound integrations (Gmail, Drive, Sheets, payment gateways) go through
  `IntegrationModule` adapters with per-tenant OAuth credentials stored
  encrypted (§46) — never hard-coded, never in frontend code.

### Partner API (external ERP integration — docs/architecture.md §6)

A third, narrower namespace alongside `/api/v1/platform/*` and
`/api/v1/public/verify/*` above — for a trusted external system (currently
Baza ERP) acting as an API client against exactly one laboratory tenant's
data, not for interactive tenant/platform users:

- `/api/v1/partner-credentials` — **tenant-authenticated**
  (`JwtTenantAuthGuard` + `PermissionGuard`, same as any other tenant
  route), Owner/Admin only. `POST` issues a new credential and returns the
  raw key exactly once; `GET` lists issued credentials (never the raw key
  or its hash); `DELETE /:id` soft-revokes one (cross-tenant 404, never
  403, never a hard delete). `POST /:id/replacement` issues a further key
  for the same partner as an existing one (same permission as `POST`,
  cross-tenant 404); a key from plain `POST` is always a new partner.
  Partners of one laboratory cannot see each other's certification
  requests — see `docs/partner-api.md` "Partners and keys".
- `/api/v1/partner/*` — **partner-authenticated**: `PartnerAuthGuard`
  (the `partner-api-key` Passport strategy), never `JwtTenantAuthGuard`.
  Auth scheme: `Authorization: ApiKey <rawkey>` — a deliberately different
  scheme word from `Bearer` (used by tenant/platform JWTs) so the two auth
  types are never confused by a client, a proxy, or a log line. Each
  credential carries an explicit `scopes` allow-list, checked per-route
  by `PartnerScopeGuard` (four scopes as of Partner API v1 — see
  `docs/partner-api.md`; Phase 0 shipped only `partner:ping`, used by
  `GET /api/v1/partner/me`). A revoked key and a key that never existed
  both return the same generic `401 Unauthorized` with no distinguishing
  detail — matching how `AuthService`/`PlatformAuthService` already
  collapse "no such user" and "wrong password" into one generic
  "Invalid credentials" response rather than leaking which case applied;
  this repo has no implemented global exception filter yet that would let
  a stable `{ code, message, details? }` body distinguish the two cases
  cleanly, so Phase 0 follows the existing convention instead of inventing
  a new one. Phase 0 shipped auth plumbing and the one smoke-test route
  only.
- **Partner API v1** adds certificate lookup
  (`GET /partner/certificates/:number`, `POST /partner/certificates/status`)
  and certification requests (`/partner/submissions`), a per-key rate
  limit (60/minute, `429` + `Retry-After`), a 64 KB body cap on
  `/api/v1/partner/*` only, and one error shape
  (`{ statusCode, error, message }`, `message` always a single string) for
  every refusal on those routes, applied by a controller-level filter
  rather than a global one. The contract, the per-type field mapping and
  the operator notes are in **`docs/partner-api.md`**, which is the
  canonical reference for this namespace.
- `/api/v1/partner-submissions` — **tenant-authenticated** like any other
  staff route: the laboratory's side of a certification request (queue,
  accept, reject), gated by `partnerSubmission:read` /
  `partnerSubmission:manage` (`docs/permission-matrix.md`).
