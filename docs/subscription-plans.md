# Subscription plans and the monthly certificate allowance

GemLab OS is sold by how many certificates a laboratory may newly issue in a
month. Prices, allowances and limits are rows in the `plans` table, edited by
the platform admin. No number is written in code.

## What counts

| Counts, once | Never counts, never blocked |
|---|---|
| A certificate becoming `ISSUED`, whatever formats are printed from it | Drafts and previews |
| It keeps counting if it is later revoked or replaced | Printing and reprinting |
| | QR code and certificate number checks by the public |

The month is the calendar month on the laboratory's own clock
(`Laboratory.timezone`), so a laboratory in Colombo starts again at midnight
in Colombo.

## Starting figures

Written by migration `20261223180000_certificate_plan_limits`. The owner
approved the prices on 24 Dec 2026 (migration `20261224120000_owner_plan_prices`,
which leaves a price the platform admin has already changed alone). The
allowances and limits are still drafts. `null` = no limit, or no published price.

| Plan | Certificates a month | Price a month | Staff | Branches |
|---|---|---|---|---|
| Starter | 25 | $39 | 5 | 1 |
| Professional | 150 | $99 | 20 | 3 |
| Business | 500 | $199 | 100 | 10 |
| Enterprise | no limit, or an agreed number | by quote | no limit | no limit |

- `Subscription.agreedCertificatesPerMonth` holds a number agreed with one
  laboratory and replaces the plan's own. Changing plan clears it.
- A laboratory with no subscription gets Starter, never "no limit".
- Gem Research Lab Ceylon, the first laboratory, is on Enterprise.
- The staff and branch limits are stored but not enforced yet: there is no
  screen for a laboratory to add staff or branches.

## Decided, not built yet

Decided by the owner on 24 Dec 2026. None of it exists, so no page may offer it.

- 14 days free for a new laboratory, then the plan's monthly price.
- A starter pack: 5 certificates for $1.
- Card payment through Stripe or Payoneer (the owner has not chosen between them).

## At the limit

| State | When | Effect |
|---|---|---|
| `OK` | under 80% | none |
| `NEARLY_USED` | from 80% | warning in GemlabOS |
| `USED_UP` | allowance reached | issuing refused: `403`, code `CERTIFICATE_LIMIT_REACHED` |
| `STOPPED` | subscription `CANCELLED` | issuing refused: `403`, code `SUBSCRIPTION_STOPPED` |
| `NO_LIMIT` | no limit set | none |

A refused draft stays a draft and uses up no certificate number. `PAST_DUE`
does not stop a laboratory working.

`CertificateService.issue()` checks twice: once before allocating a number,
and once inside the issuing transaction with the laboratory's row locked
(`SubscriptionService.reserveIssue`). The second check decides, so people
issuing the last certificate at the same moment cannot go over the limit. Any
new way of issuing must call `reserveIssue` inside its own transaction.

## Routes

| Route | Who |
|---|---|
| `GET /laboratory/certificate-allowance` | laboratory staff with `certificate:read`, own laboratory only |
| `GET /platform/plans`, `PATCH /platform/plans/:tier` | platform admin |
| `GET`, `PUT /platform/laboratories/:id/subscription` | platform admin |
| `GET /public/plans` | anyone; the pricing page reads it |

Plan and subscription changes are written to the audit log.

## Number prefixes

Certificate numbers are looked up publicly with no laboratory given, so two
laboratories may never share a prefix. `Laboratory.certificateNumberPrefix` is
unique. When it is left empty, a free one is made from the laboratory's name
(`apps/api/src/laboratory/number-prefix.ts`).

## Turning it on

`prisma migrate deploy` is the only step. There are no new environment
variables. If two laboratories already share a prefix, the unique index
refuses to build: give one of them a new prefix first.
