# Company imports and Connected/Uploaded workspaces

## My contribution and the existing backend

The company import backend began with teammate commit `a166653`, followed by worker, queue, progress and concurrency improvements in November. I did not implement that entire ingestion foundation.

My contributions include import/feed-review presentation work in `84ecfe7` and `5344022`, workspace and review integration in `114b727`, source unification in `e5d2aab`, and automatic mapping/streamlined import flow in `e44b9e0`.

The final local EXPO follow-up added explicit header-derived currency metadata, fixed large-file recent rows and prepared a planner-statistics migration. Those changes have implementation and test evidence but were uncommitted when this documentation was prepared, so I describe them separately from my Git-verified work.

## What the import feature does

The import flow accepts a supported company transaction file, identifies its columns, previews validation, confirms a specific preview revision and processes its records through the source-bound pipeline. The UI displays progress and activates the uploaded data workspace when processing completes.

There are two distinct file experiences in the application:

- **Company transaction import** sends data to the backend and stores source-bound receipts/jobs.
- **Company profile analysis** on AI Model reads a file locally to summarize patterns; it does not import transactions or retrain the model.

This distinction avoids implying that a local profile has entered the accounting pipeline.

## End-to-end flow

```mermaid
flowchart TD
    File[CSV/XLSX company file] --> Upload[Upload and parse]
    Upload --> Mapping[Proposed or saved mapping]
    Mapping --> Preview[Backend row validation preview]
    Preview -->|rejected rows or ambiguity| Review[Correct mapping/file]
    Review --> Preview
    Preview --> Confirm[Confirm exact preview revision]
    Confirm --> Receipts[Atomic receipts and jobs]
    Receipts --> Validation[Validation worker]
    Validation --> Audit[Source-bound audit worker]
    Audit --> Progress[Authoritative progress]
    Progress --> Workspace[Activate Uploaded Dashboard]
```

The database confirmation path retains source locks, revision checks, deduplication and audit attribution. The browser does not insert individual transactions directly to simulate a finished import.

## Mapping implementation

[`companyImportAutoMap.js`](../../frontend/src/services/companyImportAutoMap.js) proposes mappings from recognized headings. It supports identity, timestamp, amount, currency, vendor, invoice, creator/approver, approval limit/role and category aliases.

[`companyImportMapping.js`](../../frontend/src/services/companyImportMapping.js) serializes the selected mapping for the backend. [`CompanyImports.jsx`](../../frontend/src/pages/CompanyImports.jsx) manages upload, preview, confirmation and progress. Saved mappings are reused only when the referenced columns exist in the uploaded file.

Automatic mapping is a proposal, not proof of correct records. It examines sample date/number shapes and declares formats. For slash dates, the code uses a day-first format when sample evidence requires it; otherwise it uses its defined month-first convention. Ambiguous dates therefore deserve inspection rather than an assumption that every regional file was inferred perfectly.

Backend [`ingestion_mapping.py`](../../backend/app/services/ingestion_mapping.py) validates allowed fields, transformation declarations, currency lists and identity namespaces. [`company_imports.py`](../../backend/app/services/company_imports.py) handles file parsing and preview construction, including saved spreadsheet values and date interpretation.

## API and database integration

Current import endpoints use `/api/v1/company-imports`:

| Method/path suffix | Purpose |
|---|---|
| `GET /capabilities` | Read feature availability. |
| `GET /sources` | List allowed import sources for the Admin flow. |
| `POST /uploads` | Parse an upload under a selected source. |
| `POST /{batch_id}/preview` | Validate the declared mapping and identity column. |
| `POST /{batch_id}/confirm` | Confirm the chosen revision. |
| `GET /{batch_id}/progress` | Read processing status. |
| `GET /history` | Read source import history. |

The API is in [`api/company_imports.py`](../../backend/app/api/company_imports.py). Source authorization is checked by backend/RPC operations, independently of the workspace selection.

Key tables include `company_import_batches`, `ingestion_sources`, `ingestion_mappings`, `ingestion_receipts` and `ingestion_jobs`. Source mappings supply canonicalization rules; receipts preserve incoming records and validation provenance; jobs track work and leases. Feed review and exception state form a separate workflow from connected application alerts.

```mermaid
flowchart LR
    Source[ingestion_sources] --> Batch[company_import_batches]
    Source --> Mapping[ingestion_mappings]
    Mapping --> Receipt[ingestion_receipts]
    Batch --> Receipt
    Receipt --> Job[ingestion_jobs]
    Receipt --> Assessment[Feed assessment/review records]
```

This is a logical processing diagram, not a claim that every arrow is a direct foreign key. The migrations define the precise keys and constraints.

## Currency defect found in the exact-file test

The final acceptance file used an `amount_sar` heading. The frontend recognized the amount column and SAR as a supported currency, but that did not populate canonical currency when no separate currency field existed.

The local follow-up adds optional `amount_currency` metadata. The backend permits it only when:

1. The amount maps to a single explicit column heading carrying the same currency.
2. No explicit currency field is mapped.
3. The currency is in the declared supported list.

It records `currency_basis` with type `AMOUNT_COLUMN_HEADER`, column and currency. A plain `Amount` column cannot silently become SAR, and a real row-currency column cannot be overridden.

Unset metadata is omitted during serialization so existing mappings retain their previous serialized shape. This matters because mapping revisions and deduplication must not change for files that did not use the new feature.

Exact imported decimal text is preserved. The source workbook's numeric XML total was `SAR 111760103.81000000007170`; the display rounds to `SAR 111,760,103.81`. This is not evidence that all transaction creation paths use identical precision handling: the live transaction API has its own numeric contract.

## Workspace selection

[`WorkspaceProvider.jsx`](../../frontend/src/workspace/WorkspaceProvider.jsx) keys workspace state to identity and obtains available sources through `/feed-review/capabilities` and `/feed-review/sources`. [`workspace.js`](../../frontend/src/workspace/workspace.js) stores a per-subject preference in session storage.

Supported Uploaded equivalents are Dashboard, Transactions, Needs Review and Reports. Other pages continue to use their connected behavior. “Needs Review” names source exceptions without presenting them as ordinary application alerts.

If the backend no longer lists a selected source, the provider falls back to Connected. A newly imported source triggers a source-list reload before the provider decides whether it is available. Local storage is a convenience, not an authorization grant.

## Large-file correctness and queue diagnosis

The final local test found two separate defects:

- Above 2,000 records, the Uploaded Dashboard discarded its first page and displayed no recent transactions. The local correction retains that page for recent activity but does not treat it as a whole-population risk/coverage sample.
- A worker plan cached against an empty queue became inefficient after a large atomic insert. The proposed `20261203180000_refresh_import_queue_statistics.sql` refreshes derived planner statistics after at least 1,000 new inserts, with a tolerated two-second metadata-lock limit.

The queue fix preserves existing financial records, leases and confirmation semantics. Its migration execution is outside this documentation task. [The performance document](14-testing-debugging-and-performance.md) records the measured before/after claim time.

The UI also uses **Processed** for completed jobs. A completed job is not proof that accounting controls had enough verified context to be evaluated.

## Testing and lessons

Tests include [`importAutoMap.test.js`](../../frontend/test/importAutoMap.test.js), [`companyImportBrowser.test.js`](../../frontend/test/companyImportBrowser.test.js), [`phaseNineBrowser.test.js`](../../frontend/test/phaseNineBrowser.test.js), [`test_ingestion_mapping.py`](../../backend/tests/test_ingestion_mapping.py) and [`company-imports.test.mjs`](../../backend/test-support/company-imports.test.mjs).

Final local acceptance reconciled all 9,477 records in the exact requested file through the real HTTP list endpoint, including IDs, amounts, vendors, categories and Riyadh timestamps. Processing completed, but missing verified source context correctly left controls/model scoring unavailable. No production import was performed.

I can explain import integration as a chain of explicit declarations: identity, number format, time interpretation, source authority and revision. Convenient automatic mapping is useful only when backend validation and preserved source evidence keep it accountable.
