# GemLog Core — role and permission matrix

- **Status:** Proposed design for review; not yet enforced by application code.
- **Scope:** Shared organization identity, Gem Traders, Gem Marketplace and Gem Lab OS.
- **Security rule:** This matrix is a design contract, not proof that a route is protected. Every permission must be enforced by the API and tested server-side.

## 1. Identity boundaries

| Principal | Purpose | Identity boundary |
|---|---|---|
| Platform administrator | Operate the GemLog platform and review marketplace applications | Separate platform identity; never a tenant membership by implication |
| Organization owner | Manage one business organization and its members | Authenticated organization membership |
| Organization administrator | Perform delegated organization administration | Explicit membership role and scoped permissions |
| Organization staff | Perform assigned operational tasks | Least-privilege membership permissions |
| Marketplace reviewer | Review seller applications and publishing eligibility | Explicit platform-side reviewer permission; all decisions audited |
| Public visitor | Discover published listings and verify public certificates | No private organization context |

## 2. Proposed permission matrix

Legend: **Yes** = allowed when the organization entitlement and resource state permit it; **Scoped** = limited to assigned organization, records or workflow; **No** = denied by default.

| Capability | Platform admin | Org owner | Org admin | Staff | Marketplace reviewer | Public |
|---|---:|---:|---:|---:|---:|---:|
| View platform health/configuration | Yes | No | No | No | Scoped | No |
| View own organization profile | Scoped | Yes | Yes | Scoped | No | No |
| Update organization profile | No by default | Yes | Scoped | No | No | No |
| Invite/deactivate organization members | No by default | Yes | Scoped | No | No | No |
| Assign organization roles | No by default | Yes | Scoped | No | No | No |
| View private trader inventory | No by default | Scoped | Scoped | Scoped | No | No |
| Create/update trader inventory | No by default | Scoped | Scoped | Scoped | No | No |
| View private purchase cost/supplier data | No by default | Scoped | Scoped | Scoped | No | No |
| Submit seller application | No | Yes | Scoped | No | No | No |
| Review/approve/reject seller application | No by default | No | No | No | Yes | No |
| Publish marketplace listing | No by default | Only after seller approval | Scoped after approval | Scoped after approval | No | No |
| View public published listing fields | Yes | Yes | Yes | Yes | Yes | Yes |
| Issue laboratory certificate | No by default | No | No | No | No | No |
| View/manage laboratory records | No by default | Only with lab entitlement and role | Scoped | Scoped | No | No |
| Verify public certificate | Yes | Yes | Yes | Yes | Yes | Yes |
| View audit events | Scoped | Scoped to own org | Scoped | No by default | Scoped to reviewed decisions | No |

## 3. Non-negotiable authorization rules

1. Organization ownership does not grant platform administration or marketplace review privileges.
2. A marketplace reviewer does not gain access to private inventory, purchase costs, supplier details or customer records.
3. Seller application submission never grants seller publishing entitlement.
4. Seller approval is a distinct, permission-gated and audited action. The applicant cannot approve their own application.
5. Public listing endpoints expose only an explicit public DTO allowlist; never return inventory or ORM objects directly.
6. Laboratory permissions and certificate issuance remain governed by the existing laboratory authorization model until a separately reviewed migration is implemented.
7. Every organization-scoped API request derives organization context from verified membership/session claims. A client-supplied organization ID is only a resource locator and must never establish authority.
8. Platform support access to tenant data is denied by default. Any future break-glass access must be time-limited, reason-coded and audited.

## 4. Required audit events

At minimum, record actor, action, organization/resource reference, timestamp, decision and correlation ID for:

- organization creation, suspension and reactivation;
- member invitation, removal, role and permission changes;
- seller application submission, evidence changes, approval and rejection;
- marketplace listing publication, unpublication and moderation;
- platform support access and sensitive export;
- laboratory entitlement or accreditation-related administrative changes.

Do not put passwords, bearer tokens, API keys, full payment credentials or unnecessary personal data in audit payloads.

## 5. API threat model and test acceptance

| Threat | Required control | Required negative test |
|---|---|---|
| IDOR / guessed foreign record ID | Query scoped to authenticated organization | User A cannot read/update/delete User B's record |
| Organization spoofing | Derive authority from verified membership | Body/query organization ID cannot switch tenant context |
| Privilege escalation | Server-side permission checks on every mutation | Staff cannot assign owner or platform roles |
| Seller self-approval | Reviewer identity and applicant organization must differ | Applicant cannot approve their own application |
| Public data leakage | Dedicated public DTO with field allowlist | Public response contains no cost, supplier, customer or private stock fields |
| Stale membership | Check active membership/role on sensitive requests or enforce revocation strategy | Removed member loses access within documented revocation window |
| Platform/tenant token confusion | Separate signing secrets and strict token scopes | Tenant token rejected by platform routes and vice versa |
| Audit tampering/omission | Append-only audit behavior and transactional event writes where practical | Sensitive mutation fails or records a corresponding audit event |

## 6. Implementation sequence

1. Review this matrix and the multi-business tenancy ADR.
2. Inventory existing laboratory roles, guards, endpoints and data relations.
3. Produce a reviewed schema diagram and additive migration plan.
4. Implement organization/membership primitives with no legacy laboratory behavior change.
5. Add cross-tenant and privilege-escalation tests before connecting business modules.
6. Implement entitlements and seller review as separate state machines.
7. Add marketplace public DTOs and leakage tests.

**No database schema, production data or existing certificate workflow is changed by this document.**
