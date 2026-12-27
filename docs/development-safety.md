# Secure Development & Release Gates

These rules apply to every GemLog change, including UI-only work.

## Repository workflow

- Work on a feature branch; never push feature work directly to the protected release branch.
- Keep changes small and reviewable. Do not mix unrelated refactors with feature work.
- Open a draft pull request early. Do not merge or deploy without explicit Owner approval.
- Preserve existing laboratory, certificate, QR and public verification behavior unless a separately reviewed change explicitly requires otherwise.

## Application security

- Validate all request payloads with DTOs and reject unknown fields.
- Derive tenant/organization context from verified authentication and membership, never from a request body, query parameter or URL alone.
- Apply authorization on every backend route. Hiding a button in the UI is not authorization.
- Scope every read and write to the authenticated tenant. Return not-found for foreign-tenant record IDs.
- Use explicit response DTOs/selects for public endpoints. Never serialize private ORM records directly.
- Keep secrets in environment/secret stores. Never commit credentials, tokens, private keys or real customer data.
- Treat uploads, external URLs, webhooks and user-provided rich text as untrusted input.
- Rate-limit public and authentication endpoints before opening them to the internet.
- Log sensitive administrative actions without logging passwords, tokens or unnecessary personal data.

## Database and migrations

- Every tenant-owned record must have a clear tenant boundary and indexed foreign key.
- Use database constraints for uniqueness and invariants; do not rely on UI validation.
- Migrations must be additive where practical, repeatable in CI, and reviewed for locks, backfills and rollback/restore strategy.
- Never run an untested migration against production.
- Verify row counts, foreign keys and tenant ownership after backfills.
- Keep certificate numbers, issued certificate data and QR identifiers immutable according to their domain rules.

## Required verification

- Lint and typecheck pass.
- Production build passes.
- Unit and integration tests pass.
- Cross-tenant tests cover foreign IDs and unauthorized mutations for tenant-scoped endpoints.
- Migration drift check and disposable-database migration tests pass.
- Any security-sensitive behavior has negative tests (unauthenticated, wrong role, wrong tenant, invalid state).
- Update `PROGRESS.md` only with work actually implemented and evidence actually observed.

## Release gate

A green CI run is necessary but not sufficient. Production release requires a reviewed PR,
verified backup/restore readiness, staging/UAT evidence and explicit Owner approval.
