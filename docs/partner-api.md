# Partner API v1

The Partner API lets one trusted external system — today the Baza ERP
("BazaWeb") — look up a laboratory's certificates and send it
certification requests. This file is the canonical reference: **Part 1 is
the contract**, fixed between the server (this repository) and the client;
**Part 2** says how this server implements it, including every place where
the contract left a choice; **Part 3** is for whoever runs the laboratory's
installation.

Neither side changes a path, field name, status value or status code in
Part 1 without the other.

---

## Part 1 — The contract


Fixed contract shared by two builds: the GemLab API (server) and Baza ERP
"BazaWeb" (client). Neither side changes a field name, status value, status
code or path without the other; if something here is impossible or wrong,
report it instead of silently diverging.

Base URL: `${GEMLAB_API_BASE_URL}/api/v1/partner`
Auth: `Authorization: ApiKey <raw key>` (existing Phase 0 mechanism). A key
belongs to exactly one laboratory; every response is scoped to that
laboratory. Anything belonging to another laboratory is indistinguishable
from "does not exist" (404, same body).
All bodies JSON, UTF-8. Timestamps ISO-8601 UTC. Errors:
`{ "statusCode": number, "error": string, "message": string }`.
401 = missing/invalid/revoked key. 403 = key lacks the scope. 404 = not
found. 409 = conflict. 422/400 = validation. 429 = rate limited (client
backs off; `Retry-After` seconds when present).

### Scopes
- `partner:ping` — existing `GET /me`.
- `partner:certificates:read` — certificate lookup + status.
- `partner:submissions:write` — create/cancel certification requests.
- `partner:submissions:read` — read certification requests.
`GET /me` → `{ laboratoryId, laboratoryName, scopes: string[], credentialName }`
(`laboratoryName` is new; clients must tolerate its absence).

### Certificate object
```json
{
  "certificateNumber": "GRL-2026-000005",
  "type": "GEMSTONE_IDENTIFICATION",
  "status": "ISSUED",
  "issuedAt": "2026-12-23T06:10:00.000Z",
  "statusChangedAt": "2026-12-23T06:10:00.000Z",
  "supersededByCertificateNumber": null,
  "verificationUrl": "https://gemlab.baza-boutique.com/verify/GRL-2026-000005",
  "laboratoryName": "Gem Research Lab Ceylon",
  "subject": {
    "kind": "GEMSTONE",
    "species": "Natural corundum",
    "variety": "Padparadscha",
    "color": "Orangish pink",
    "shape": "Cushion",
    "cut": "Modified brilliant cut",
    "weightCarats": "1.09",
    "dimensionsMm": "8.31 x 5.24 x 5.33",
    "transparency": "Transparent",
    "origin": "Not requested",
    "treatment": "Indication of heating",
    "description": "A loose faceted gemstone"
  },
  "submissionId": null
}
```
- `type`: `GEMSTONE_IDENTIFICATION | DIAMOND_GRADING | COLORED_STONE_ORIGIN | JEWELLERY_APPRAISAL | PEARL_IDENTIFICATION`.
- `status` exposed to partners: `ISSUED | AMENDED | SUPERSEDED | REVOKED`.
  DRAFT / PENDING_APPROVAL / CANCELLED certificates are never returned (404).
- `subject.kind`: `GEMSTONE | JEWELLERY`. Every `subject` field except `kind`
  is a string or null; unknown extra fields may appear and must be ignored.
  Numbers are sent as strings exactly as printed on the certificate.
- Never included: appraised value, customer identity, internal notes, staff
  names, scan analytics, photo URLs (v1).

#### `GET /certificates/{certificateNumber}` — scope `partner:certificates:read`
Number is matched case-insensitively after trim. 200 → Certificate object.

#### `POST /certificates/status` — scope `partner:certificates:read`
Body `{ "certificateNumbers": ["GRL-2026-000005", "…"] }` (1–100 items).
200 → `{ "certificates": [Certificate…], "notFound": ["…"] }`.
Used by the ERP's scheduled refresh.

### Submission (certification request) object
A request from the partner to have an item certified. The physical item still
has to reach the lab; the lab accepts the request when it arrives.
```json
{
  "id": "sub_ck…",
  "externalReference": "INV-000123",
  "status": "REQUESTED",
  "itemKind": "GEMSTONE",
  "requestedCertificateType": "GEMSTONE_IDENTIFICATION",
  "description": "1.09 ct padparadscha sapphire, cushion",
  "declared": { "species": null, "variety": "Padparadscha", "weightCarats": "1.09", "color": null, "shape": "Cushion" },
  "notes": "Customer needs it by Friday",
  "sampleNumber": null,
  "certificateNumbers": [],
  "rejectionReason": null,
  "createdAt": "…", "updatedAt": "…"
}
```
- `status`: `REQUESTED` (sent, item not yet at the lab) → `RECEIVED` (lab
  accepted it and registered a sample; `sampleNumber` set) → `CERTIFIED`
  (at least one certificate ISSUED for it; `certificateNumbers` filled).
  Terminal alternatives: `REJECTED` (by the lab, `rejectionReason` set),
  `CANCELLED` (by the partner, only while `REQUESTED`).
- `declared` values are the partner's claims, never lab findings.

#### `POST /submissions` — scope `partner:submissions:write`
Body: `externalReference` (required, 1–64 chars), `itemKind`
(`GEMSTONE|JEWELLERY`), `requestedCertificateType`, `description` (required,
≤ 500), `declared` (optional object of string|null, known keys above),
`notes` (optional, ≤ 1000).
Idempotent on (`laboratory`, `externalReference`) while a non-terminal
submission exists: repeating the call returns 200 with the existing
submission instead of creating a second one. 201 on creation.

#### `GET /submissions/{id}` — scope `partner:submissions:read` → Submission.
#### `GET /submissions?updatedSince=<ISO>&limit=<1..100>&cursor=<opaque>` — scope `partner:submissions:read`
200 → `{ "submissions": [Submission…], "nextCursor": string|null }`, ordered
by `updatedAt` ascending. Used by the ERP's scheduled refresh.
#### `POST /submissions/{id}/cancel` — scope `partner:submissions:write`
200 → Submission (`CANCELLED`). 409 if not `REQUESTED`.

### Limits
- 60 requests/minute per key (429 beyond). Bodies ≤ 64 KB.
- No webhooks in v1: the ERP polls (`POST /certificates/status`,
  `GET /submissions?updatedSince=`) on a schedule and on demand.

---

## Part 2 — How this server implements it

Code: `apps/api/src/partner/` (the partner-facing routes),
`apps/api/src/partner-submission/` (requests, including the laboratory's
side), `apps/api/src/partner-credential/` (keys and scopes).

### Every route

| Route (under `/api/v1/partner`) | Scope | Success |
|---|---|---|
| `GET /me` | `partner:ping` | 200 |
| `GET /certificates/:certificateNumber` | `partner:certificates:read` | 200 |
| `POST /certificates/status` | `partner:certificates:read` | 200 |
| `POST /submissions` | `partner:submissions:write` | 201 created, 200 existing |
| `GET /submissions` | `partner:submissions:read` | 200 |
| `GET /submissions/:id` | `partner:submissions:read` | 200 |
| `POST /submissions/:id/cancel` | `partner:submissions:write` | 200 |

Each request passes, in order: the 64 KB body cap, `PartnerAuthGuard` (the
key), `PartnerRateLimitGuard` (60/minute per key), `PartnerScopeGuard` (the
route's one declared scope). A route that declares no scope is refused, so
a new route cannot be left open by forgetting the decorator.

`laboratoryId` always comes from the key. No route accepts it from the
client, and anything belonging to another laboratory is answered with the
same 404 body as something that does not exist.

### Errors

Every refusal has the contract's shape. `message` is always one string
(several validation problems are joined with `; `).

| Status | When |
|---|---|
| 400 | Invalid body or query (unknown field, wrong type, too long, bad `cursor`, bad `updatedSince`), or a body that is not valid JSON |
| 401 | Missing, malformed, unknown or revoked key — one body for all four |
| 403 | The key lacks the route's scope: `Missing required scope: <scope>` |
| 404 | Not found, not visible to partners, or another laboratory's |
| 409 | The submission is not in a status that allows the action |
| 413 | Body larger than 64 KB |
| 429 | More than 60 requests in the last minute; `Retry-After` is the number of seconds until the next request will be accepted |

Validation problems are **400**, never 422. The body cap is checked before
the key, so an oversized or malformed body is answered 413 / 400 even
without a valid key.

### Scopes

A key's stored scopes are exactly what is enforced; no scope implies
another. Issuing a key without choosing scopes grants all four. Keys
issued before v1 hold only `partner:ping`: they keep working for `GET /me`
and get 403 everywhere else until a new key is issued (scopes cannot be
edited on an existing key).

A key sees every submission and certificate of its laboratory, including
submissions created with another key of the same laboratory.

### Certificates

Only certificates with status `ISSUED`, `AMENDED`, `SUPERSEDED` or
`REVOKED` exist as far as a partner can tell.

The response is built by an allow-list (`partner-certificate.mapper.ts`):
a field is sent only if it is named there, so a field added to a
certificate later is not exposed by default. `subject` is read from the
issued certificate's own data — what is printed — never from the intake
record, which holds what the customer claimed.

| Certificate type | `kind` | Standard fields filled (from the certificate's field) | Extra fields |
|---|---|---|---|
| `GEMSTONE_IDENTIFICATION` | `GEMSTONE` | species, variety, color, shape, cut, weightCarats, dimensionsMm, transparency, origin, treatment (`treatmentDisclosure`), description (`itemDescription`) | — |
| `DIAMOND_GRADING` | `GEMSTONE` | color (`colorGrade`), shape, weightCarats (`caratWeight`), dimensionsMm (`measurementsMm`) | `clarity`, `cutGrade`, `fluorescence` |
| `COLORED_STONE_ORIGIN` | `GEMSTONE` | species, origin (`originOpinion`), treatment | `originConfidence` |
| `PEARL_IDENTIFICATION` | `GEMSTONE` | species (`pearlType`), shape, dimensionsMm (`sizeMm`), treatment | `nacreQuality` |
| `JEWELLERY_APPRAISAL` | `JEWELLERY` | none — all are null | `itemType`, `metalType`, `grossWeightGrams`, `gemstoneSummary` |

A standard field the type does not have is `null`. Extra fields follow the
same rule as the standard ones (string or null); the contract tells
clients to ignore fields they do not know.

Never sent, for any type: appraised or estimated value and its currency,
the customer, internal comments, the customer's reference, the signatory
or any staff name, internal ratings, photos, the QR token, scan events.
A partner lookup is not a public verification: it writes no verification
event and does not count towards scan analytics.

- `verificationUrl` is `PUBLIC_VERIFICATION_BASE_URL` + `/` + the
  certificate number — the public site's "verify by number" page.
- `statusChangedAt` is the issue time while the certificate is `ISSUED`,
  and afterwards the time the certificate record last changed. There is no
  dedicated column for it yet, so after a status change it is "no earlier
  than the change", not an exact timestamp.
- `supersededByCertificateNumber` is always `null`: the data model does
  not yet link a certificate to the one that replaces it.
- `submissionId` is set when the certificate's stone or jewellery item
  belongs to the sample registered for a submission.
- `POST /certificates/status`: `certificates` is in the order asked;
  numbers are trimmed and matched case-insensitively; a number asked twice
  is answered once; `notFound` lists the (trimmed) numbers as they were
  sent.

### Submissions

- `id` is `sub_` followed by an opaque identifier. Anything else is a 404.
- `POST /submissions`: `externalReference`, `itemKind`,
  `requestedCertificateType` and `description` are required. Strings are
  trimmed. `declared` may hold only the five known keys, each a string
  (≤ 200) or null; an unknown key is a 400. The response always has all
  five keys.
- **Idempotency.** "Non-terminal" means `REQUESTED` or `RECEIVED`. While
  such a submission exists for the same laboratory and
  `externalReference`, repeating the call returns it with 200 and changes
  nothing — the new body is ignored. Once it is `CERTIFIED`, `REJECTED` or
  `CANCELLED`, the same reference creates a new submission (201). The
  database enforces this with a partial unique index, so two simultaneous
  calls cannot both create one.
- `GET /submissions`: ordered by `updatedAt` then `id`, both ascending.
  `updatedSince` is inclusive (`>=`). `limit` defaults to 50. `nextCursor`
  is `null` on the last page; otherwise pass it back unchanged, with the
  same `updatedSince`. Paging is stable when many submissions share one
  `updatedAt`.
- `updatedAt` moves whenever anything a partner can see changes: a status
  change, a sample number, a further certificate issued for the same
  item, or a change to one of its certificates' status (for example a
  revocation). A client polling with `updatedSince` therefore sees a
  revocation as its submission coming round again, and reads the detail
  from `POST /certificates/status`.
- `certificateNumbers` lists every partner-visible certificate for the
  item, oldest first, including revoked ones. A `CERTIFIED` submission
  stays `CERTIFIED` if its certificate is later revoked; the certificate
  carries the revocation.

### Status changes

| From | Action | By | To |
|---|---|---|---|
| `REQUESTED` | accept | laboratory staff | `RECEIVED` |
| `REQUESTED` | cancel | partner | `CANCELLED` |
| `REQUESTED`, `RECEIVED` | reject (reason required) | laboratory staff | `REJECTED` |
| `RECEIVED` | a certificate is issued for the item | automatic | `CERTIFIED` |

Anything else is a 409 and changes nothing. Every change writes an audit
log entry (`partnerSubmission.create`, `.accept`, `.reject`, `.cancel`,
`.certify`, `.certificatesChanged`) with the previous and new state.

`CERTIFIED` needs no action by anyone: after every successful change made
through the certificate routes, the laboratory's open submissions are
reconciled with its certificates
(`certificate-change.interceptor.ts`). The same reconciliation runs
whenever submissions are read, so a certificate changed by any other path
is picked up on the next read.

### The laboratory's side (GemlabOS "Partner requests")

Staff routes, under `/api/v1/partner-submissions`, with the normal staff
sign-in:

| Route | Permission |
|---|---|
| `GET /` (optional `?status=`) and `GET /:id` | `partnerSubmission:read` |
| `POST /:id/accept` | `partnerSubmission:manage`, plus the intake permission for everything it registers |
| `POST /:id/reject` — body `{ "reason" }` | `partnerSubmission:manage` |

Accepting registers a sample through the ordinary intake services, or
links one that is already registered (`existingSampleId`). It can also
register the gemstone or jewellery item and record a "Received" custody
event. Because those are the same records the intake pages create, the
user also needs `sample:create`, and `gemstone:create` /
`jewellery:create` / `custody:create` for the optional parts. What the
partner declared is shown to staff and pre-filled in the form, but only
what staff confirm is saved to the laboratory's records.

### Limits

- The rate limit is counted per key in the API process's memory. With one
  API process (the current deployment) that is exactly 60 per minute; with
  several processes behind a load balancer each would count separately,
  and the counter should move to a shared store first.
- Refused requests (401, 429) do not count towards the limit.

---

## Part 3 — Running it

### Configuration (API)

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_VERIFICATION_BASE_URL` | `http://localhost:3000/verify` | Base of `verificationUrl`. In production set it to the public site's verify page, e.g. `https://<public-site>/verify`. |
| `PARTNER_RATE_LIMIT_PER_MINUTE` | `60` | Requests per key per minute. Leave unset to keep the contract's limit. |

After deploying, apply the database migration
(`20261223073110_partner_api_v1`) and run the seed once more: it adds the
two `partnerSubmission:*` permissions and grants them to the built-in
roles of the seeded laboratory. A laboratory created earlier by other
means needs the same grants added to its roles.

### Issuing a key for the ERP

1. Sign in to GemlabOS as a laboratory owner or administrator and open
   **Partner access**.
2. Under **Issue a key**, name it after the system that will use it
   (staff see this name beside every request) and leave all four boxes
   ticked — the ERP uses all of them.
3. Press **Issue key**, then **Copy key**. The key is shown this once and
   cannot be shown again; only a fingerprint of it is stored.
4. In the ERP's server configuration set `GEMLAB_API_BASE_URL` to this
   API's address (without `/api/v1/partner`) and store the key as its
   GemLab API key. Do not put the key in a browser-visible setting, a
   ticket or a chat message.
5. Confirm from the ERP side: `GET /api/v1/partner/me` answers with the
   laboratory's name and the four scopes.

If a key may have leaked, or the system is retired, press **Revoke** next
to it. It stops working at once; issue a new key to reconnect.

The same thing without the UI, for scripts (the response's `rawKey` is the
key, returned only here):

```
POST /api/v1/partner-credentials        Authorization: Bearer <staff token>
{ "name": "Baza ERP", "scopes": ["partner:ping", "partner:certificates:read",
  "partner:submissions:write", "partner:submissions:read"] }
```

### Handling requests

Requests the ERP sends appear in GemlabOS under **Partner requests**.
When the item arrives, **Accept & register sample**; if it should not be
certified, **Reject** with a reason the partner will read. Issue the
certificate the normal way under **Issue Certificates** — the request
becomes Certified and the ERP receives the certificate number on its next
refresh.

### Not in v1

- Webhooks: the ERP polls.
- Revoking a certificate: the Partner API reports `REVOKED`, but
  GemlabOS has no screen or route that revokes a certificate yet.
- Photos and documents.
