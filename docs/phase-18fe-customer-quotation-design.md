# Phase 18F-E — Customer quotation design and review packet

## Status and evidence boundary

This is a design-only deliverable. It makes no application, model, database, migration,
dependency, integration, delivery, payment, or quotation-issuance change.

The supplied brief names a different repository (`travel-crm-saas`) and requires four prior
Phase 18F documents. This workspace is `theapexvoyager`; none of the named documents exists
here. This document therefore distinguishes verified code evidence from proposed design and
does not claim missing functionality exists.

**FINAL STATUS: QUOTATION DESIGN PREPARED / IMPLEMENTATION APPROVAL PENDING.**

## 1. Existing capability review

| Concern | Evidence | Verified state | Required gap |
| --- | --- | --- | --- |
| Enquiry/customer | `models/Lead.ts`, `lib/leads.ts` | Single-agency internal Leads include optional contact data and legacy references. No Customer model or customer-enquiry relation exists. | Tenant-scoped Customer and Enquiry identities and relationship validation. |
| Itinerary versions | `models/Journey.ts` | Journey has one mutable itinerary plus `updatedAt`; no immutable version record exists. | Immutable itinerary version/snapshot records. |
| Costing revisions | `models/JourneyCosting.ts`, `services/pricing/journeyCostingStore.service.ts` | Local JSON revisions have versions, parent IDs, stale-write rejection, and owner-approved immutability. They are not persistent tenant CRM records. | Tenant-scoped persistent costing revisions. |
| Selling-price policy | `services/pricing/journeyCosting.service.ts`, Phase 14 docs | Current costing has recommendations, tax support, and multiple rounding modes. It does not evidence the requested Phase 18F-D authoritative whole-INR group-price policy. | Verify/implement the approved Phase 18F-D policy first. |
| Privacy boundary | `app/api/internal/journey-costing/route.ts`, `app/api/journey-quotes/route.ts` | Internal costing is development/loopback-only. Public journey quotes are field-by-field safe but ephemeral, anonymous signed price snapshots, not CRM quotations. | Persistent safe quotation projection and document boundary. |
| Tenants | Reviewed models/routes/services | No tenant IDs, tenant guards, or tenant-scoped indexes found. | Foundational tenant layer before quotation work. |
| Permissions | `models/AdminUser.ts`, `lib/adminGuard.ts` | Server-side roles are `OWNER`/`EMPLOYEE`; no quotation capability or tenant membership exists. | Capabilities plus tenant membership policy. |
| Entitlements | Repository search | No quotation subscription-entitlement check found. | Server-side entitlement decision point. |

Do not repurpose `/api/journey-quotes`: it is not linked to customers/enquiries, persists no
record, has only a short signed-token lifetime, and intentionally neither reserves availability
nor confirms a booking.

## 2. Proposed quotation architecture

Create a future tenant-scoped `Quotation` aggregate. The authenticated tenant is resolved on
the server; a client-supplied `tenantId` is never an authority.

```text
Quotation
  id, tenantId, quotationNumber, agencyReference?
  customerId, enquiryId
  itineraryVersionRef { itineraryId, version }
  costingRevisionRef { costingId, revision }
  travellerSnapshot { count, travelDates, destinationOrRoute }
  customerPackageSnapshot
  pricingSnapshot
  validUntil, status: DRAFT | ISSUED | EXPIRED | SUPERSEDED
  revisions[] audit events
  createdBy/createdAt, issuedBy/issuedAt, supersededBy?, recordVersion
```

`customerPackageSnapshot` is an immutable, customer-visible copy of the selected itinerary,
destination/route, inclusions, exclusions, notes, branding, and agency contacts. `pricingSnapshot`
contains only currency, authoritative group selling price, traveller count, and indicative
per-person price. It does not contain the internal calculation path.

### Integrity and concurrency

- Unique index: `{ tenantId, quotationNumber }`.
- Optional partial unique index: `{ tenantId, agencyReference }`, only if the owner requires it.
- Customer, enquiry, itinerary version, and costing revision must each belong to the active
  tenant. The enquiry/customer relation must be validated server-side.
- References identify exact immutable versions/revisions; a “latest” pointer is forbidden at
  issue time.
- Draft writes require `recordVersion`/ETag compare-and-swap. A mismatch returns conflict;
  it never silently overwrites a colleague's draft.
- Issuance atomically verifies the draft version and freezes customer-safe snapshots and audit
  actor/timestamp.

## 3. Customer-safe data contract

Use a dedicated allowlist DTO. Never return a full costing object and hide values in React.

```ts
type CustomerQuotationView = {
  quotationNumber: string;
  agency: { name: string; logoUrl?: string; contact: { phone?: string; email?: string; address?: string } };
  customer: { displayName: string };
  tour: {
    title: string; destinations: string[];
    travelDates: { start: string; end: string }; travellerCount: number;
    itinerary: Array<{ day: number; title: string; description: string }>;
    inclusions: string[]; exclusions: string[]; importantNotes: string[];
  };
  price: {
    currency: 'INR'; groupSellingPriceInr: number;
    indicativePerPersonPriceInr: number; perPersonIsIndicative: boolean;
  };
  validUntil: string;
  status: 'ISSUED' | 'EXPIRED' | 'SUPERSEDED';
};
```

The draft/review DTO is separate from this customer DTO. Preview HTML, eventual PDF, download
metadata, and public-facing errors consume only this safe projection.

## 4. Strict financial privacy controls

Customer-visible responses and documents must never expose supplier unit/total costs, internal
markup amount/percentage, rounding adjustment, gross profit/margin, internal costing notes, or
private supplier information. This prohibition includes API JSON, HTML, PDF text, metadata,
title, filename, client state, and error messages.

Controls:

1. Build the DTO field-by-field from an issued snapshot; do not spread a costing document.
2. Keep renderers typed to the customer DTO and prohibit imports of costing/supplier types.
3. Authorize before reading/rendering/exporting; use generic non-enumerating customer errors.
4. Use `no-store` for internal draft/review and protected document responses.
5. Add static import-boundary checks and runtime deep-key/value scans.

Adversarial fixtures must contain distinctive supplier costs, markup, rounding adjustment,
profit, supplier name, and private note values. Tests must prove those values/keys are absent
from success JSON, error JSON, HTML, PDF text, title/meta tags, filename, JSON-LD, and browser
state payloads.

## 5. Lifecycle and financial consistency

```text
DRAFT --explicit authorized issue--> ISSUED --validity passes--> EXPIRED
  |                                      |
  +--optimistic-lock edits---------------+--new issued revision--> SUPERSEDED
```

- **DRAFT:** Editable by an authorized capability. It cannot issue until required customer-safe
  content, relationship checks, dates, traveller count, entitlement, and exact references pass.
- **ISSUED:** Immutable. Its safe package, price, notes, branding, and revision references do
  not change. Issuance is not a booking, availability hold, invoice, payment, or acceptance.
- **EXPIRED:** Historical/readable but not currently valid after the agreed validity boundary.
- **SUPERSEDED:** A prior issued snapshot linked to a newly issued replacement; never edited.

Editing an issued quote creates a new draft seeded from history and requires explicit reissue.
This prevents silent repricing. Audit events record create/edit/issue/expiry/supersession attempts
using server timestamps and authenticated actor IDs.

The requested Phase 18F-D policy is a prerequisite because its source is missing here:

- INR only; manual fixed or percentage markup; exact arithmetic;
- final group selling price rounded upward to whole INR;
- group price authoritative; per-person amount indicative where division is non-exact;
- tax excluded.

The issued quotation stores that specific immutable costing revision and price snapshot. It must
not recalculate, reinterpret old rounding, or absorb later supplier/costing changes.

## 6. Customer document and preview design

Render responsive HTML from `CustomerQuotationView`, then later feed the same DTO to a PDF
adapter. Layout order:

1. Agency branding/contact, quotation number, validity date.
2. Customer name, tour title, destinations, dates, traveller count.
3. Day-wise itinerary.
4. Inclusions and exclusions.
5. Authoritative group price and clearly labelled indicative per-person price.
6. Important notes and only approved customer-facing terms.
7. Agency contact footer.

Use semantic headings/lists, one-column mobile layout, print CSS, and no horizontal clipping.
Do not render supplier/profit/internal content, unsupported payment terms, cancellation promises,
automatic GST assumptions, availability guarantees, or booking-confirmation language. No public
link, email, WhatsApp delivery, or PDF export is implemented in this phase.

## 7. Multi-tenant security design

Every action resolves authenticated identity and tenant membership server-side before any read.

| Capability | Suggested default | Required server checks |
| --- | --- | --- |
| Draft create/edit | `QUOTATION_DRAFT_WRITE` | Tenant membership, entitlement, customer/enquiry ownership, optimistic lock. |
| Internal review | `QUOTATION_READ_INTERNAL` | Tenant filter and non-enumerating denial. |
| Issue/supersede | `QUOTATION_ISSUE` | Explicit stronger capability, immutable-reference checks, audit, atomic freeze. |
| Customer document/export | `QUOTATION_EXPORT` | Tenant filter, safe DTO only, authorized issued state. |

The current `requireAdmin` helper demonstrates a useful server-side pattern but is not a
tenant-aware quotation authorization policy. Client-side hiding is never authorization. Cross-
tenant/missing resources must produce the same caller-appropriate non-enumerating response.
Exports authorize before content read and must not leave predictable public artifacts.

## 8. Owner decisions requiring approval

| Decision | Safe recommendation only |
| --- | --- |
| Numbering | Tenant-local atomic `Q-YYYY-000001`, allocated at issue. |
| Draft number | Use opaque draft ID; reserve customer number on issue. |
| Validity | Seven calendar days through 23:59:59 in agency timezone. |
| Issue authority | Owner-only first; delegate only explicit capability with audit. |
| Supersession | New draft/new issue; atomically supersede prior issued quote. |
| Terms | Tenant-approved templates and safe per-quote notes only. |
| Branding | Validated name/logo/contact/legal footer snapshotted at issue. |
| PDF | HTML first; approve renderer, retention, and download authorization first. |
| Sending | Out of MVP; no public links/email/WhatsApp until a reviewed future phase. |
| Acceptance | Out of scope; never a booking or payment effect. |

## 9. Bounded implementation roadmap

1. Tenant/customer/enquiry/version prerequisites plus draft quotation and internal safe preview.
2. Immutable issuance, audit, validity, supersession, concurrency, and privacy test suite.
3. Responsive customer document and controlled PDF export from the safe DTO.
4. Optional separately reviewed delivery integrations.

The smallest independently testable next slice is tenant-scoped **draft quotation plus internal
customer-safe HTML preview**, with no issue, PDF, public URL, or customer contact.

## 10. Acceptance test plan

- Draft validation, tenant isolation, authorization, entitlement, and customer/enquiry matching.
- Exact immutable itinerary-version and costing-revision linkage.
- Concurrent stale draft update rejection and auditable winner.
- Explicit issue authorization and issued snapshot immutability after source changes.
- Historical price consistency: no reprice/reinterpretation after issue.
- INR/group authoritative/upward-rounding and indicative non-exact per-person tests.
- Deep financial-privacy tests for JSON, errors, HTML, PDF text, metadata, filenames, and
  client payloads.
- Responsive/mobile/print preview and long-itinerary no-clipping tests.
- Tests prove no invoice, payment, booking confirmation, public link, email, WhatsApp, or real
  customer/financial side effect.

## 11. Preservation results

- Added only this document under `docs/`.
- No application source, model, migration, dependency, environment setting, Apex UI, real
  customer data, quotation issuance, payment, invoice, integration, commit, push, merge, or
  deployment was performed.
- The dirty worktree was not reset, staged, or changed outside this document.
- The requested 93 retained Apex fingerprints, known `next-env.d.ts` baseline discrepancy, and
  asserted seven high toolchain/trusted-proxy findings remain outside this phase. No verification
  artifact for the fingerprint count or named Phase 18F documents was present, so none is
  independently claimed verified here.

Hosted pilots and production/commercial launch remain **NO-GO** pending prerequisites, owner
decisions, implementation, and independent verification.
