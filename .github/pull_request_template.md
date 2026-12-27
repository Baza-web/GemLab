## What changed?
<!-- Describe the user-visible and backend behavior. -->

## Why?
<!-- Link the roadmap item or decision record. -->

## Security and tenant isolation
- [ ] Tenant context is derived from authenticated server-side identity.
- [ ] Every read/write is scoped to the tenant and permission checked.
- [ ] Public responses expose only explicitly approved fields.
- [ ] No secrets or real customer data are included.
- [ ] Negative tests cover unauthenticated, unauthorized and cross-tenant access where relevant.

## Data and migration safety
- [ ] No schema change, or migration plan and rollback/restore strategy are documented.
- [ ] Existing certificate, QR and verification behavior is preserved.
- [ ] No production data or deployment has been changed.

## Validation evidence
- [ ] Lint
- [ ] Typecheck
- [ ] Build
- [ ] Unit/integration tests
- [ ] Migration drift and migration tests (if schema changed)

## Release
- [ ] `PROGRESS.md` reflects only verified work.
- [ ] Draft PR reviewed; merge/deploy requires explicit Owner approval.
