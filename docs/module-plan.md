# Module Implementation Plan

Maps master-spec sections to backend modules (see `docs/architecture.md` §2)
and the roadmap phase each is built in. "Config-gated" means the laboratory
activates only the sub-services it's actually competent/equipped for (§2) —
these are not all-or-nothing modules.

| Module | Spec sections | Phase | Config-gated? |
|---|---|---|---|
| TenancyModule, IdentityModule | 4, 5, 35 | 1 | no (platform core) |
| LaboratoryModule (onboarding) | 6 | 1 | no |
| CustomerModule | 32, 33 | 2 | no |
| SampleIntakeModule | 8, 9 | 2 | no |
| GemstoneModule (incl. digital passport) | 10, 20 | 2–3 | yes, by gemstone category |
| JewelleryModule | 16 | 2–3 | yes |
| TestingModule (methods library + measurements) | 11, 18, 19 | 3 | yes, by method |
| TreatmentModule | 12 | 3 | yes |
| OriginModule | 13 | 3 | yes, origin-opinion capable labs only |
| DiamondModule | 14 | 3 | yes |
| PearlModule | 15 | 3 | yes |
| PreciousMetalModule | 17 | 3 | yes |
| EquipmentModule | 29 | 6 | no, but entries only for owned equipment |
| QualityModule | 30 | 6 | yes, by accreditation scope |
| ValuationModule | 31 | 7 | yes, licensed appraisers only |
| CertificateModule | 21, 22, 23 | 4, MVP pulled forward ahead of Phase 3 this session | no (core), 5 fixed types at launch |
| QrVerificationModule | 24, 25, 26 | 5, MVP (token + public verify) pulled forward with CertificateModule | no |
| ApprovalModule | 27, 28 | 4–5 | workflow shape configurable |
| FinanceModule | 34 | 7 | yes, currency/tax config |
| DocumentModule | 37 | cross-cutting, introduced phase 2 | no |
| TaskModule (automation/notifications) | 36 | 7 | yes |
| AiAssistantModule | 38 | 8 | yes, opt-in |
| ReportingModule | 39 | 8 | no |
| IntegrationModule | 41 | 8 | yes, per integration |
| SubscriptionModule | 42 | 9 | no (platform core) |
| SuperAdminModule | 4 | 1 | no (platform core) |
| AuditModule | 46 | 1 | no (cross-cutting) |

## Proposed additions from industry research (not yet committed scope)

See `docs/competitive-research.md` for the sourced findings behind these.
Listed here so they're visible in the module map, but they are proposals
pending an Owner decision, not committed phases:

| Proposed addition | Would live in | Notes |
|---|---|---|
| Trade/bulk verification API | QrVerificationModule | mirrors GIA Report Check Plus |
| Embeddable live verification widget | QrVerificationModule | for retailer/marketplace listings; must call the live endpoint on every render, never cache a cached "valid" |
| Digital wallet pass (Apple/Google Wallet) | CertificateModule | optional job alongside PDF render at issuance |
| Physical inscription linkage | GemstoneModule | optional metadata field, not an equipment integration |
| Public methodology/standards disclosure page | QualityModule | generated from existing TestingMethodVersion history |
| ProvenanceReferenceModule (external ledger link) | new, optional, Enterprise-tier | links out to e.g. Provenance Proof; we do not build blockchain infrastructure ourselves |

Internationalization (§40) is not a separate module — it's a cross-cutting
concern (locale, currency, timezone, date/number formatting) baked into
`packages/shared` types and the `LaboratoryModule` config from Phase 1
onward, so later modules don't need retrofitting.
