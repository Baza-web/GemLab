# Permission Matrix (Phase 1 model)

Permissions are `module:action` strings (e.g. `certificate:issue`,
`gemstone:examine`, `finance:invoice.create`), grouped into Roles. Roles are
laboratory-owned (a laboratory can customize/add roles) except the platform
`SUPER_ADMIN` role, which is global and cannot be assigned to a tenant user.

A Permission can be additionally scoped by:
- **Module** (e.g. only Gemstone module)
- **Branch** (user restricted to one or more branches)
- **Action** (read / create / update / approve / issue / revoke)
- **Record ownership** (e.g. "own examinations only" for junior roles)

## Built-in roles (seed data, customizable per tenant)

| Role | Typical permissions |
|---|---|
| Laboratory Owner | all modules, all actions, billing |
| Laboratory Admin | all modules except billing/subscription |
| Laboratory Manager | operational modules, approvals, reports |
| Senior Gemologist | gemstone/jewellery examine + review, cannot issue alone |
| Gemologist | gemstone/jewellery examine (own records) |
| Diamond Specialist | diamond module examine + review |
| Jewellery Testing Specialist | jewellery + precious metal examine |
| Precious Metal Analyst | precious metal module examine |
| Laboratory Assistant | sample intake, chain of custody, read-only elsewhere |
| Reception Officer | customer + intake create, no testing access |
| Quality Manager | quality module full, read-only elsewhere |
| Technical Reviewer | review step only, cannot self-approve own examinations |
| Certificate Approval Officer | approval step only |
| Certification Officer | certificate issuance, QR generation |
| Finance Officer | finance module full |
| Customer Service | customer + portal support, no testing/finance |
| Auditor | read-only, cross-module, including audit log |
| Read-Only User | read-only, configurable scope |

## Separation-of-duties rule (hard rule, not configurable away)

The same user cannot be both the **examiner** and the sole **approver** of
the same Certificate when the laboratory's workflow requires independent
review (§27). The `ApprovalModule` enforces this at the service layer
regardless of role permission flags — a permission can grant the *ability*
to approve, but the workflow engine still blocks self-approval on records
the same user authored, unless the laboratory explicitly configures
one-person approval for that certificate type.

## Phase 1 implementation

Phase 1 ships the RBAC schema (`Role`, `Permission`, `RolePermission`,
`UserRole`), the guard/decorator mechanism (`@RequirePermission('module:action')`),
and the seed roles above for the GRL tenant. Per-record/branch-level
restriction and the separation-of-duties enforcement are wired in as the
owning modules (Testing, Certificate, Approval) are built in later phases —
the matrix above is the target shape they are built against.

## Phase 2 additions

- `customer:read`, `customer:create`, `customer:update` — granted to
  Laboratory Owner/Admin/Manager, Reception Officer, and Customer Service;
  read-only for the Read-Only role. See `apps/api/prisma/seed.ts` for the
  exact grants, which are the source of truth alongside this doc.
- `document:read`, `document:create` — granted broadly across testing and
  front-of-house roles; every role that can touch a sample or customer file
  can at least view and upload documents.
- `sample:read`, `sample:create`, `custody:create` — `sample:create` and
  `custody:create` (register a sample / record a receive-transfer-dispatch-
  return event) are granted only to Reception Officer and Laboratory
  Assistant, matching this table's "sample intake, chain of custody" and
  "customer + intake create" rows. `sample:read` is granted broadly — every
  testing specialist role, Customer Service, Laboratory Manager, and
  Read-Only — since knowing a sample's status and custody history is
  read-only information many roles legitimately need.
- `certificate:read`, `certificate:create` (start a DRAFT certificate),
  `certificate:issue` (DRAFT → ISSUED, allocates the certificate number and
  QrIdentifier) — the MVP has no ApprovalModule workflow yet, so
  `certificate:issue` is the only gate on an irreversible action; granted
  to Laboratory Owner/Admin and the **Certification Officer** role (its
  stated purpose in this table: "certificate issuance, QR generation").
  `certificate:create` is additionally granted to every testing specialist
  role (Senior Gemologist, Gemologist, Diamond Specialist, Jewellery
  Testing Specialist, Precious Metal Analyst), since drafting a
  certificate from a registered gemstone/jewellery item is part of their
  normal workflow even before a full examination/approval pipeline
  exists — but not `certificate:issue`, which stays with the
  Certification Officer / Owner / Admin, a light separation-of-duties
  stand-in until the real ApprovalModule ships. `certificate:read` alone
  is additionally granted to Laboratory Manager, Customer Service, and
  Read-Only.
  Supplying a **manual certificate number** at issue (optional
  `certificateNumber` on `POST /certificates/:id/issue`,
  `docs/certificate-engine.md` "Numbering") is part of the same
  `certificate:issue` action — no separate permission exists for it, so a
  role that cannot issue cannot choose a number either.
  The public verification endpoints (`/api/v1/public/verify/*`) require no
  permission at all — they are intentionally unauthenticated, per
  `docs/qr-verification.md`.
- `gemstone:read`/`gemstone:create`, `jewellery:read`/`jewellery:create` —
  registration-only actions (no examination/testing permissions exist yet;
  those ship with the Phase 3 Testing Engine as `gemstone:examine` etc.).
  `*:create` (register an item, attach a photo) follows the same pattern as
  `sample:create`: Reception Officer and Laboratory Assistant only, since
  intake is a front-of-house/assistant task in this table. `*:read` is
  granted broadly, including every testing specialist role, since they need
  to see what has been registered before they can examine it.

## Phase 3 additions (Testing Engine foundation)

- `testingmethod:read` — view the testing method library and its versions;
  granted broadly (every testing specialist role, Laboratory Manager,
  Laboratory Assistant, Quality Manager, Technical Reviewer, Auditor,
  Read-Only). `testingmethod:manage` — create a method or a new version of
  one; granted only to Laboratory Owner/Admin and **Quality Manager** (its
  stated purpose in this table: "quality module full"), matching how the
  method library is effectively a quality-control asset even though the
  `TestingModule` itself ships in Phase 3.
- `gemstone:examine`/`jewellery:examine` — record an Examination (and its
  Measurements) against a gemstone or jewellery item. Granted per this
  table's per-role specialization, not as a blanket pair: **Senior
  Gemologist** and **Gemologist** get both (plain "gemstone/jewellery
  examine"); **Diamond Specialist** gets only `gemstone:examine` ("diamond
  module examine" — a diamond is registered as a Gemstone, and the
  DiamondGrading specialized result table is a later increment); **Jewellery
  Testing Specialist** and **Precious Metal Analyst** get only
  `jewellery:examine` ("jewellery + precious metal examine" / "precious
  metal module examine" — the PreciousMetalTest specialized result table is
  a later increment, so for now both map onto examining the jewellery item
  itself). The service layer re-checks this per-subject-type at measurement-
  record time too (not just at Examination-create time), since one
  Examination's subject type is fixed at creation but a Measurement is
  recorded against it in a second call.
- `examination:read` — view examinations and their measurements; granted
  broadly alongside `testingmethod:read` (every testing specialist role,
  Laboratory Manager, Laboratory Assistant, Quality Manager, Technical
  Reviewer — "review step only" — Auditor, Read-Only). Not granted to
  Reception Officer or Customer Service, matching this table's "no testing
  access" / "no testing/finance" rows.

## Phase 0 additions (ERP Integration — Partner API)

- `partnerCredential:create` — issue a new Partner API credential
  (`POST /api/v1/partner-credentials`) or revoke an existing one
  (`DELETE /api/v1/partner-credentials/:id`) — paired on one permission
  rather than split per-verb, since issuing and revoking a security-
  sensitive external credential are the same capability in practice (the
  same role that may hand out a key must be the one that can pull it
  back). Granted only to **Laboratory Owner** and **Laboratory Admin** —
  minting a credential that lets an external system act against this
  laboratory's data is exactly the kind of action this table's "all
  modules, all actions, billing" / "all modules except billing" rows are
  meant to gate, not a front-of-house or testing-specialist task.
- `partnerCredential:read` — list issued Partner API credentials
  (`GET /api/v1/partner-credentials`; the response never includes the raw
  key or its hash). Also Owner/Admin only in Phase 0 — there is no
  Auditor/Read-Only grant yet, unlike `audit:read`, since a partner
  credential's mere existence is itself sensitive (it names an external
  system with API access to this tenant's future data) in a way a
  read-only audit trail viewer does not need. See `apps/api/prisma/seed.ts`
  for the exact grants, which are the source of truth alongside this doc.

## Google Drive backup additions

- `driveBackup:manage` — connect or reconnect the laboratory's Google
  Drive (`POST /api/v1/drive-backup/connect`), disconnect it
  (`DELETE /api/v1/drive-backup/connection`), queue every missing
  certificate (`POST /api/v1/drive-backup/backup-all`) and retry one
  (`POST /api/v1/drive-backup/certificates/:certificateId/retry`). Granted
  to **Laboratory Owner only** — deliberately *not* to Laboratory Admin,
  unlike every other permission so far: connecting a Drive stores a live
  credential to an outside account and decides where a copy of every
  certificate the laboratory issues is sent. The seed therefore keeps it
  out of the list Laboratory Admin receives wholesale
  (`apps/api/prisma/seed.ts`). The OAuth callback
  (`GET /api/v1/drive-backup/oauth/callback`) carries no staff token — a
  browser redirect cannot — and is authorised by its signed, single-use
  `state`, which is bound to the laboratory and user who started it; that
  user's `driveBackup:manage` is checked again when the callback arrives.
- Seeing backup status (`GET /api/v1/drive-backup/status`,
  `GET /api/v1/drive-backup/certificates`) needs no new permission: it is
  `certificate:read` — whoever may view certificates may see whether they
  are backed up. The responses never contain the Google token, Drive file
  ids or checksums.
- `GET /api/v1/render/certificates/:id` is not a staff endpoint and has no
  permission: it accepts only the 60-second render token the backup worker
  mints for one certificate (docs/drive-backup.md, "PDF copies").

## Partner API v1 additions

The laboratory's side of a certification request sent by a partner system
(GemlabOS "Partner requests", `/api/v1/partner-submissions` —
`docs/partner-api.md`).

- `partnerSubmission:read` — see the queue of partner requests and each
  request's detail, including the partner's declared (unverified) details
  and links to the sample and certificates.
- `partnerSubmission:manage` — accept a request (which registers or links
  a sample) or reject it with a reason the partner will read.

| Role | `partnerSubmission:read` | `partnerSubmission:manage` |
|---|---|---|
| Laboratory Owner, Laboratory Admin | yes | yes |
| Reception Officer | yes | yes |
| Laboratory Assistant | yes | yes |
| Laboratory Manager | yes | no |
| Every other built-in role | no | no |

Accepting and rejecting are intake decisions — is the item here, is it
something this laboratory certifies — so they sit with the roles that
already register samples, not with the testing or approval roles. The
Laboratory Manager can watch the queue without acting on it.

`partnerSubmission:manage` is not a way around the intake permissions:
accepting registers real intake records, so the same user must also hold
`sample:create`, and `gemstone:create`, `jewellery:create` or
`custody:create` for each optional thing the accept registers. A request
without them is refused with a 403 that names the missing permission, and
nothing is created.

Partner credentials themselves are unchanged from Phase 0
(`partnerCredential:create` / `partnerCredential:read`, Owner and Admin
only). What is new is that issuing takes a `scopes` list — see
`docs/partner-api.md` "Scopes".

`POST /api/v1/partner-credentials/:id/replacement` (issue a replacement
key for the same partner) needs `partnerCredential:create`, the same
permission as issuing and revoking; it adds no permission of its own.
`partnerSubmission:read` shows a laboratory's staff the requests of all
its partners. Isolation between partners applies to partner keys, not to
staff — see `docs/partner-api.md` "Partners and keys".

There is still no permission that maps to the partner key itself: a
partner key is not a user and holds scopes, not permissions. It can never
reach a staff route, and a staff token can never reach `/api/v1/partner/*`.

## E-mails to clients

No new permissions; existing ones are combined (`docs/client-emails.md`):

| Action | Permission |
|---|---|
| Settings, example and test message | `laboratory:update` (Owner, Admin) |
| See a certificate's client and the e-mails sent | `customer:read` and `certificate:read` |
| Send a certificate's e-mail by hand | `certificate:handle` and `customer:read` |
| Add or correct a sample's customer | `sample:create` and `customer:read` |

`certificate:handle` alone is not enough to send, because sending shows and
uses a client's address.

## A laboratory's own certificate style

No new permissions (`docs/certificate-engine.md`, "A laboratory's own
certificate style"):

| Action | Who |
|---|---|
| Send a design, add files, see progress, check, approve, ask for a change, stop | `laboratory:update` (Owner, Admin) |
| See which designs can be ticked when issuing | `certificate:read` |
| Check that a form's text fits | `certificate:create` |
| Issue in a design | `certificate:issue` |
| List of all requests, builder, AI helper, send, take back, stop | platform owner only (`JwtPlatformAuthGuard`, `/platform/certificate-styles`) |

The platform owner's token is refused on a laboratory's routes and the
reverse. Another laboratory's design answers 404, the same as one that does
not exist. There is no platform route that approves a design.
