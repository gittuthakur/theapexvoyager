# Supplier Management — database schema changes (Phase B, Module 2)

Status: **documented before applying; nothing has been migrated.** All changes are *additive*: four NEW collections
and one optional field on quotation line items. No existing collection is altered, renamed, backfilled or dropped.
Mongoose creates each collection and its indexes lazily on first use (`autoIndex`); there is no migration script and
no data is copied from the dev-only file library (`.local-journey-costing/supplier-library`) or the stays/hotel catalogue.

## New collections

| Collection | Purpose | Key indexes |
|---|---|---|
| `suppliers` | Supplier directory: identity, contact, areas, GST, document references, internal notes, hotel properties/room categories, status | unique `{type, nameKey}` (duplicate prevention); unique partial `{gstNumber}` where present; unique `{code}`; `{status, type}` |
| `supplierrates` | Net/selling/seasonal hotel and transport rates with validity, blackout dates, route rates; `revisions[]` keeps every prior version | `{supplierId, kind, status}`; `{kind, destinationKey, status, validTo}` |
| `supplieravailabilities` | One record per `{rateId, windowFrom, windowTo}`: explicit availability status, last checked, by whom, supplier response, confirmation reference; `history[]` of every transition | unique `{rateId, windowFrom, windowTo}`; `{supplierId, status}` |
| `supplierevents` | Append-only enquiry/response/confirmation/cancellation/note log used for performance counts | `{supplierId, at}`; `{kind, at}` |

Supplier codes (`SUP-000001`) reuse the existing generic `quotationcounters` collection with `_id: "SUPPLIER"` (no new counter collection).

## Changed (no DDL)

`quotations.data.hotels[].supplierLink` and `quotations.data.transport[].supplierLink` — optional embedded object
`{ supplierId, supplierCode, rateId, rateVersion, windowFrom, windowTo, availabilityId?, estimatedKm?, importedAt }`.
`Quotation.data` is a `Mixed` field, so no schema or index change is required. Old quotations simply have no link.
Usage counts (archive warning) query `data.hotels.supplierLink.supplierId` / `data.transport.supplierLink.supplierId`;
at current volumes no index is needed — add one if the quotations collection grows large.

## Deletion policy

There is no delete endpoint and no delete service function. Suppliers and rates are archived/deactivated only; a
supplier referenced by any quotation can never be removed. Rate and availability history is append-only.

## Rollback

Drop the four new collections and the `SUPPLIER` counter document; old quotations ignore the unknown `supplierLink` field.
