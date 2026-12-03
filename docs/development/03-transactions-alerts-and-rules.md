# Transactions, alerts and audit-rule presentation

## What I worked on

I built the early Transactions and Transaction Detail frontend in `2a28078`, the Alerts workflow in `7e62cb3`, and the Audit Rules page in `65ad852`. These followed my risk/data correctness work in `9eb8b02`.

Later contributions included detail-loading fixes in `dc368a4`, rendering and pagination refinements in October, server-supported list filters in `9de2d31`, and readable transaction references plus alert-rule filtering in `1d38343`.

The original backend audit rules, eligibility engine, saved evaluations, anomaly scoring and combined scoring were implemented by my teammate. My contribution here is presenting their results correctly and, in later commits, extending the list APIs and SQL filters that the UI needed.

## The problem behind the feature

An auditor needs to move from an overview to a specific transaction and understand its amount, supplier, rule outcomes and review state. A list is misleading if its totals represent only the current page, its filters run against a different population, or a missing risk score is displayed as low risk.

The early implementation used preview records. I corrected relationships between transactions, alerts and rule results before adding more UI. This made the preview internally consistent and gave tests meaningful edge cases.

## Risk and review are different concepts

[`utils/risk.js`](../../frontend/src/utils/risk.js) defines the preview/display thresholds:

| Score | Display classification |
|---|---|
| 0 ≤ score < 50 | Low Risk |
| 50 ≤ score < 75 | Medium Risk |
| 75 ≤ score ≤ 100 | High Risk |
| Missing, non-finite or outside 0–100 | No classification |

Connected results use the backend's classification. The helper is not a replacement scoring engine. A reviewed transaction can still be high risk; review completion is a workflow state, not a recalculation of financial risk.

The risk distribution helper excludes processing and unclassified records. It floors percentages, then assigns the remaining percentage points to the largest fractional remainders. This allows the displayed percentages to add to 100 without inventing additional transactions.

For three equally sized groups, whole-number labels cannot all be 33%. The largest-remainder method produces a consistent 34/33/33 allocation while preserving the actual counts separately.

## Lists use the server's population

Important frontend files are [`Transactions.jsx`](../../frontend/src/pages/Transactions.jsx), [`Alerts.jsx`](../../frontend/src/pages/Alerts.jsx), [`TransactionsTable.jsx`](../../frontend/src/components/TransactionsTable.jsx) and [`AlertsTable.jsx`](../../frontend/src/components/AlertsTable.jsx).

Current transaction APIs include:

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/transactions` | Page, search, sort and filter authorized transactions. |
| `GET /api/v1/transactions/filter-options` | Available filter vocabulary for that scope. |
| `GET /api/v1/transactions/{id}` | One authorized transaction and its assessment. |
| `GET /api/v1/alerts` | Server-filtered alert collection. |

Transaction list inputs include `page`, `page_size`, `search`, `sort_by`, `risk`, `rule_status`, `category` and `uncategorized`. The route rejects selecting both a category and `uncategorized`.

The frontend resets to page 1 when filters or page size change. If a mutation reduces the total and leaves the selected page beyond the final page, the resource reloads the last valid page. An empty result is different from a service failure.

The actual request-order protection in [`pagedResource.js`](../../frontend/src/utils/pagedResource.js) includes:

```js
const cancel = () => { sequence += 1; controller?.abort(); };
// After awaiting a page response:
if (request !== sequence) return;
```

This handles both compliant fetch cancellation and transports that finish after cancellation. Same-query background refresh can keep rows visible, while a new filter clears the previous population.

## Backend filter contributions

My October work changed [`api/transactions.py`](../../backend/app/api/transactions.py), [`api/alerts.py`](../../backend/app/api/alerts.py), [`repositories/supabase_transactions.py`](../../backend/app/repositories/supabase_transactions.py) and [`repositories/supabase_alerts.py`](../../backend/app/repositories/supabase_alerts.py).

The corresponding migrations are `20261031090000_ux_list_filters.sql` and `20261031120000_alert_rule_filter.sql`. Their role is to support consistent server-side filtering and alert rule criteria. Client-side filtering of one downloaded page would not produce a correct global total.

I do not claim the first live transaction integration: Git records `108f7aa` under my teammate. My earlier adapters/services prepared for that integration, and my later commits refined the connected behavior.

## Readable references without changing identifiers

Long generated IDs made lists and reports harder to scan. I added a shared presentation convention in `1d38343`, now used by [`TransactionReference.jsx`](../../frontend/src/components/TransactionReference.jsx) and [`presentation.js`](../../frontend/src/utils/presentation.js).

An actual simplified extract is:

```js
const match = GENERATED_TRANSACTION_ID.exec(value);
return match ? `TR-${match[1].slice(0, 8).toUpperCase()}` : value;
```

The accepted prefixes include generated payment IDs and supported EXPO IDs. A display value such as `TR-1234ABCD` is not guaranteed globally unique and is never used as the database key or API parameter. Full identifiers remain available in detail views and report columns.

This same rule matters for exports: shortening a visible reference must not make it impossible to reconcile the report to a stored transaction.

## Detail loading and debugging

My `dc368a4` commit introduced [`transactionDetailLoader.js`](../../frontend/src/services/transactionDetailLoader.js) and associated tests. A detail route cannot assume the requested record already exists in the current list page. The loader separates loading a requested ID from whatever records happen to be in the overview.

The current detail experience combines the transaction, available assessment/explanation data and review history. Later assigned-access work ensures an inaccessible transaction does not trigger unscoped fallback reads; see [the access document](04-identity-and-data-access.md).

## A reverted experiment I should describe honestly

`bf92eee` introduced broader data-discovery, pagination and report changes on 5 October. I reverted that change in `4ff5199` the same day. It is part of my development history, but it is not evidence that those exact changes remained in the product.

Later October/November commits independently establish the current filtering and list behavior. The Git record shows the reversion; it does not establish an undocumented reason such as a production incident, so I do not invent one.

## Tests, performance and lessons

Relevant tests include [`transactions.test.js`](../../frontend/test/transactions.test.js), [`alerts.test.js`](../../frontend/test/alerts.test.js), [`alertRulesAndReferences.test.js`](../../frontend/test/alertRulesAndReferences.test.js), [`transactionDetailLoader.test.js`](../../frontend/test/transactionDetailLoader.test.js), [`test_list_filters.py`](../../backend/tests/test_list_filters.py) and [`ux-list-filters.test.mjs`](../../backend/test-support/ux-list-filters.test.mjs).

The tests cover risk boundaries, inconsistent/missing values, filters, references, detail loading and backend query behavior. Browser tests add layout and interaction checks.

My final report/performance commit `c356f3e` also reduced unnecessary transaction enrichment reads. Its controlled route benchmark measured a median 267.2 ms before and 74.6 ms after; [the performance document](14-testing-debugging-and-performance.md) explains why that is not a hosted latency guarantee.

The main lesson is that list correctness involves the whole stack. Filters, counts, pagination, detail authorization and display formatting must describe the same records. A polished table cannot compensate for a query that uses the wrong population.
