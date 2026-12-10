# Phase B index migration (Quotation Builder + Supplier Management)

Creates the collections and indexes the new modules rely on. **Additive and idempotent. It never drops an index or a
collection and never reads or modifies documents.** The default mode is a read-only dry run.

Script: `scripts/phase-b-index-migration/migrate-phase-b-indexes.mjs`
Tests: `scripts/phase-b-index-migration/migrate-phase-b-indexes.test.ts` (includes a drift test against the Mongoose models)

## What it manages (verified against a disposable MongoDB)

| Collection | Index (name) | Options |
|---|---|---|
| `quotations` | `quotationNumber_1_revision_1` | unique |
| | `idempotencyKey_1` | unique, partial `{idempotencyKey: {$type: "string"}}` |
| | `leadId_1_createdAt_-1` | partial `{leadId: {$exists: true}}` |
| | `status_1_createdAt_-1` | |
| `quotationcounters` | (only `_id`) | collection only |
| `suppliers` | `code_1` | unique |
| | `type_1_nameKey_1` | unique |
| | `gstNumber_1` | unique, partial `{gstNumber: {$type: "string"}}` |
| | `status_1_type_1` | |
| `supplierrates` | `supplierId_1_kind_1_status_1` | |
| | `kind_1_destinationKey_1_status_1_validTo_1` | |
| `supplieravailabilities` | `rateId_1_windowFrom_1_windowTo_1` | unique |
| | `supplierId_1_status_1` | |
| `supplierevents` | `supplierId_1_at_-1` | |
| | `kind_1_at_-1` | |

Index names are Mongoose's defaults, so when the application later calls `createIndexes()` it finds identical indexes and does nothing.

## Per index it reports

- `PRESENT` – an identical index exists (same key order, `unique`, `partialFilterExpression`, no extra options).
- `WOULD-CREATE` (dry run) / `CREATED` (execute) – it was missing.
- `CONFLICTING` – an index with the same name or key exists with different options. **Nothing at all is changed** when any
  index conflicts; the script exits with code 2 and lists the conflicts. Resolve them by hand (the script never drops).
- `FAILED` – creation failed (for example a unique index over existing duplicate data). It stops at the first failure.

Exit codes: `0` ok, `2` conflict (nothing changed), `1` error/failure.

## Prerequisites

- Node 20+ and the project dependencies installed (`npm ci`), because the script uses the project's `mongoose` driver.
- A MongoDB user with the metadata actions below on the target database. The script is **metadata-only**: it runs
  `listCollections` and `listIndexes` (and, only with `--execute`, `createCollection` / `createIndex`). It never runs `find`,
  `count` or `aggregate`, so **no document-read permission (`find`) is required**, not even for the dry run.
  - Dry run (least privilege): a custom role with `listCollections` on the database and `listIndexes` on the six collections.
  - Execute (later, separately approved): additionally `createCollection` and `createIndex` on the six collections.
- The connection string is passed **explicitly** in `MIGRATION_MONGODB_URI`. The script never reads `.env` / `.env.local`.
  The URI must end with the database name. The script prints only host and database name, never credentials.

## Backup requirement (before any execute run)

Take and verify a backup or snapshot of the target database first (Atlas snapshot / `mongodump`). `--execute` refuses to
run without `--i-have-a-backup`, which is your confirmation that the backup exists and was verified.

## 1. Dry run (read-only; safe to run first, anywhere you are allowed to connect)

    MIGRATION_MONGODB_URI="mongodb+srv://<user>:<password>@<host>/<database>" \
      node scripts/phase-b-index-migration/migrate-phase-b-indexes.mjs --expect-db <database>

`--expect-db` is required and must equal the database in the URI (a typo guard). Review every line. Proceed only if there are no
`CONFLICTING` or unexpected entries.

## 2. Execute (a future, separately approved step - not run as part of preparation)

    MIGRATION_MONGODB_URI="..." \
      node scripts/phase-b-index-migration/migrate-phase-b-indexes.mjs --expect-db <database> --execute --i-have-a-backup

Run it BEFORE releasing the application code. It is safe to re-run; a second run reports everything `PRESENT`.

## 3. Verify

Re-run the dry run: every index must be `PRESENT`, exit code 0. Independently, in `mongosh`:

    db.getSiblingDB("<database>").quotations.getIndexes()
    db.getSiblingDB("<database>").suppliers.getIndexes()
    db.getSiblingDB("<database>").supplierrates.getIndexes()
    db.getSiblingDB("<database>").supplieravailabilities.getIndexes()
    db.getSiblingDB("<database>").supplierevents.getIndexes()

## Failure and rollback guidance

- **Conflict (exit 2):** nothing was changed. Inspect the named existing index; decide manually (never auto-dropped).
- **Failed (exit 1):** earlier indexes in the run stay; fix the cause (privileges, duplicate data in a unique-index collection)
  and re-run - the script resumes idempotently.
- **Rollback:** the indexes and (empty) collections are inert for old application code, so rolling back the application release needs
  no database action. Do **not** drop quotation or supplier collections or indexes once real business data exists; that
  requires an explicit data export and written approval. An unwanted new secondary index can be dropped by hand with
  `db.<collection>.dropIndex("<name>")` only after confirming nothing depends on it.

## Application-side safety net

The application also gates the first quotation/supplier write of each process on these unique indexes
(`lib/ensureIndexes.ts`): if they cannot be created, the write fails safely with the generic "Unable to ..." 503 instead of
proceeding without unique constraints. Running this migration first means that gate always finds the indexes already in place.
