# Architecture Decision Record: Evolving GEM LABS into the GemLog ecosystem

- **Status:** Proposed for implementation planning; no tenant schema changes made
- **Date:** 2026-12-27
- **Owner:** Baza Group
- **Scope:** Gem Traders, Gem Marketplace, Gem Lab OS, and shared identity

## Context

The existing codebase is a laboratory operating system. Its current tenant root is
`Laboratory`; tenant users, roles, branches, customers, samples, gemstones,
jewellery, certificates and other laboratory records are scoped with
`laboratoryId`. The tenant JWT also carries `laboratoryId`.

GemLog is intended to become a broader gemstone-business ecosystem with three
products:

1. **Gem Traders** — inventory, purchasing, sales, customers and operational
   workflows for gemstone traders.
2. **Gem Marketplace** — public gemstone discovery, with seller onboarding and
   manual approval before a business may publish listings.
3. **Gem Lab OS** — the existing laboratory workflows, including examination,
   certificates and public verification.

A gemstone trader is not necessarily a laboratory. Reusing `Laboratory` as
the tenant type for every trader or marketplace seller would misrepresent the
domain, create confusing permissions and make later migration harder.

## Decision

Do not add trader inventory or marketplace seller records directly under the
existing `Laboratory` tenant model.

Before implementing business-facing modules, design a shared **Business
Organization** tenant boundary with explicit organization types and product
entitlements. Preserve the existing laboratory domain as a specialized
profile/capability attached to an organization. The current laboratory
records and certificate workflows must remain laboratory-scoped and retain
their existing identifiers and behavior during the transition.

The detailed schema migration must be designed and tested before it is applied.
No production data migration is authorized by this ADR.

## Required target concepts

- **Organization**: the canonical tenant/account and billing boundary.
- **OrganizationType**: at minimum LABORATORY and TRADER; a seller is a
  marketplace publishing capability/status, not automatically a distinct
  organization type.
- **LaboratoryProfile**: laboratory-specific settings and accreditation
  information, linked to an Organization.
- **UserMembership**: a user-to-organization membership with role and
  permissions; one user may eventually belong to more than one organization.
- **ProductEntitlement**: Gem Traders, Gem Marketplace seller publishing and
  Gem Lab OS entitlements, controlled by plan and approval state.
- **SellerApplication**: a business application with submitted evidence,
  review history, decision reason and status. Approval/rejection actions must
  be authenticated, permission-gated and audited.
- **MarketplaceListing**: public-safe listing data separated from private
  inventory, with explicit publication status and seller eligibility checks.

## Security and data-integrity requirements

1. Resolve organization context only from authenticated membership/session
   claims. Never trust an organization ID supplied by a browser request.
2. Enforce tenant isolation in the service/repository layer and database
   defense-in-depth. Cross-tenant record lookups return not-found responses.
3. Keep platform administration identity separate from tenant identities.
   Support access to business data must be explicit, time-limited and audited.
4. A seller application does not grant publishing rights. Only a distinct,
   audited approval action can grant the marketplace seller entitlement.
5. Private stock, cost prices, supplier details and customer records must
   never be returned by public listing endpoints.
6. Public listing reads must select an explicit allowlist of fields; do not
   serialize ORM records directly.
7. Every sensitive mutation must write an audit event in the same transaction
   as the business change where practical.
8. Organization suspension, seller suspension and laboratory accreditation
   status are separate states. One must not implicitly change another.
9. All new organization-scoped modules require automated cross-tenant tests
   covering read, create, update, delete, guessed IDs and membership changes.
10. No production migration or deployment without backup verification, CI
    success and explicit Owner approval.

## Related security design

See [`gemlog-core-permission-matrix.md`](./gemlog-core-permission-matrix.md) for the proposed role matrix, audit events, API threat model and negative-test acceptance criteria. It is a design contract only; no corresponding authorization feature is claimed as implemented until API guards and tests exist.

## Migration approach (must be separately reviewed)

1. Inventory all current `laboratoryId` relations, unique constraints,
   authorization claims, seed data, API contracts and frontend assumptions.
2. Add the new Organization model and a one-to-one LaboratoryProfile link
   without removing or renaming current laboratory tables.
3. Backfill one Organization per existing Laboratory in a transaction-safe,
   repeatable migration; verify counts and foreign-key consistency.
4. Add organization memberships and dual-read/dual-write only where a
   reviewed migration plan requires it. Do not change certificate identity,
   numbering, QR tokens or public verification semantics.
5. Add cross-tenant regression tests before switching any authorization
   boundary.
6. Migrate one module at a time; retain compatibility until the old
   laboratory-scoped path is proven unused.
7. Only remove legacy fields in a later, separately approved migration.

## Explicit non-goals for this step

- No schema changes.
- No production data changes.
- No change to certificate issuance, QR verification or laboratory auth.
- No automatic seller approval.
- No public access to trader inventory.
- No new third-party integrations or secrets.

## Acceptance gate before implementation

- Schema diagram and migration plan reviewed.
- Permission matrix covers organization owner, staff, seller reviewer,
  laboratory staff and platform administrator.
- API threat model covers IDOR, cross-tenant access, privilege escalation,
  public data leakage and seller self-approval.
- Migration dry-run and rollback/restore test pass on a disposable database.
- CI includes tests for all security acceptance scenarios.
