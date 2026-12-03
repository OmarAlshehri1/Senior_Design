# Testing, debugging and measured performance

## My contribution and the shared test suite

I added early frontend risk tests in `9eb8b02`, then expanded tests alongside transactions, alerts, rules, settings, API adapters, permissions, management and accessibility. Later commits add browser fixtures, backend API tests and isolated SQL checks for my filtering, assigned-access, collaboration, progress and reporting changes.

The full backend test suite also contains extensive teammate-authored engine, persistence, model, ingestion and workflow coverage. A total suite count is a project validation result, not the number of tests I personally wrote.

My `c356f3e` commit includes measured export/transaction performance changes. The later six-sheet export work and final queue diagnosis are local uncommitted follow-up. The results below preserve those attribution boundaries.

## Different test layers answer different questions

```mermaid
flowchart TD
    Pure[Pure helper/model tests] --> API[FastAPI service and route tests]
    SQL[Disposable PGlite SQL tests] --> API
    API --> Integrated[Local real frontend/API/database acceptance]
    Fixtures[Browser fixture tests] --> Layout[Interaction, responsive layout and accessibility]
    Integrated --> Exports[Generated PDF, HTML and Excel artifacts]
    Exports --> Native[Native Excel and rendered PDF inspection]
    Hosted[Authorized hosted acceptance] --> Operations[Actual production role and service behavior]
```

The arrows describe supporting evidence, not a rule that passing a lower layer guarantees the next. A stubbed browser can prove that an error banner appears; it cannot prove that production RLS denied a query.

The frontend uses Node's built-in test runner. Browser support talks to Chrome through CDP and fixture APIs, rather than assuming a Playwright dependency. Backend tests use pytest and FastAPI test clients. SQL integration uses `@electric-sql/pglite` with disposable schemas/data.

## Recorded verification milestones

| Evidence stage | Backend | Frontend | Isolated SQL | Important qualification |
|---|---|---|---|---|
| Auditor enforcement, `b4bd0e4` | 601 passed; 3 pre-existing failures | Focused checks documented in commit | 75 passed | Historical full suite was not clean. |
| Initial EXPO readiness | 647 passed | 447 passed | 116 passed | Local implementation/fixture evidence. |
| Comprehensive report correction | 651 passed | 449 passed | 117 passed | Additional export-specific reruns recorded separately. |
| Premium Excel milestone | 657 passed | No new full total claimed in its record | No new full total claimed | Six workbook checks repeated after final formatting adjustment. |
| Final local EXPO acceptance | 662 passed | 451 passed | 117 passed | Frontend count includes one discovered acceptance-helper module. |

These counts belong to different revisions/runs and must not be added together. The final report also records lint, production build and `git diff --check` passing, with one existing Starlette/httpx deprecation warning in backend tests. No suites were rerun for this documentation-only task.

## Debugging story: stale test adapters

The initial EXPO backend baseline had three failures because local bridge/mock support lacked `claim_feed_work`. The readiness report records updating those adapters and verifying the real isolated pipeline.

That does not make the earlier `b4bd0e4` suite retrospectively clean. At that earlier milestone, the failures were reproduced from untouched HEAD and explicitly recorded. Keeping the baseline visible is more useful than removing inconvenient history from an interview story.

## Debugging story: browser test cleanup

The readiness run exposed a cleanup hang with unbounded parallel browser tests. The recorded correction releases the pipe and caps frontend test concurrency at two. The current script is:

```json
"test": "node --test --test-concurrency=2"
```

The tradeoff is predictable browser-test lifecycle and reduced contention, rather than maximizing simultaneous processes. A browser suite that never exits is not a successful test run even if individual assertions passed.

## Export optimization: measured before and after

Initial readiness used synthetic stored snapshots, FastAPI TestClient and isolated PGlite. It measured generation and export response construction, not internet transfer.

| Eligible test population | Excel before | Excel after initial optimization |
|---|---:|---:|
| 1,000 transactions | 4.939 s | 0.403 s |
| 7,000 transactions | 117.477 s | 2.495 s |
| 30,000 transactions | Stopped after more than 87 s | 10.687 s |

There is no completed monthly baseline, so a monthly speedup ratio would be invented. These figures are observations, not percentile distributions.

The correction removed quadratic worksheet row access, reused immutable styles, aggregated repetitive passed-control rows and separated a lightweight preview response from full export evidence. Authorization and full eligible detail remained required.

Source: [initial readiness report](../evidence/expo-readiness/qa-report.txt), with raw measurements in [`report-range-performance-before.json`](../evidence/expo-readiness/report-range-performance-before.json).

## Comprehensive detail changes the workload

The later quality correction deliberately exported more detail. Its final local API observations were:

| Period | Transactions | Generate | PDF | Excel | HTML |
|---|---:|---:|---:|---:|---:|
| Single day | 1,000 | 0.206 s | 0.210 s | 0.490 s | 0.029 s |
| Weekly | 7,000 | 1.144 s | 1.303 s | 3.167 s | 0.167 s |
| Monthly | 30,000 | 4.818 s | 6.337 s | 12.536 s | 0.755 s |

These are from the report-quality stage, before the later premium workbook layout. Comparing the first short PDF with a 253-page complete monthly report as if they did identical work would be misleading.

Source: [quality-correction report](../evidence/report-quality-correction/final-report.txt). The later six-sheet generator-only timings, 0.155 s and 1.319 s, use different 20-/1,200-transaction snapshots and are not interchangeable with these API observations.

## Transaction enrichment optimization

`c356f3e` changed [`supabase_transactions.py`](../../backend/app/repositories/supabase_transactions.py). It runs independent saved-evaluation, anomaly, combined-risk and explanation reads with a bounded `ThreadPoolExecutor(max_workers=4)`.

Persisted rule results already contain authoritative context. Duplicate-payment, invoice-splitting and ghost-vendor fallback context is fetched only for legacy IDs missing a saved evaluation. Pending jobs avoid inappropriate fallback evaluation. Work remains limited to the authorized page; no shared cross-user result cache was added.

With controlled 25 ms database reads, seven HTTP-route samples measured median **267.2 ms before → 74.6 ms after**. Read count fell from eight to five for pages with saved evaluations. This is a simulated database-latency benchmark, not a measurement of current Supabase production latency.

Regression coverage is in [`test_transaction_page_performance.py`](../../backend/tests/test_transaction_page_performance.py); the benchmark support is [`benchmark_transaction_page.py`](../../backend/scripts/benchmark_transaction_page.py).

## Queue plan diagnosis in the exact-file run

The final local SME import initially failed to finish within six minutes. The first attempt captured 52 completed rows; the profiled repeat captured 41 at its six-minute stop. This was not reported as a successful large-file run.

The investigation found a worker claim plan compiled when the queue was empty. After the large insert, the cached plan performed poorly. A controlled 9,477-row queue measured:

```text
cached claim:       4,590.72 ms
after statistics:      1.67 ms
```

The proposed statistics refresh addresses planner metadata rather than changing financial rows. It runs after at least 1,000 new inserted receipts and tolerates a contended metadata lock. Existing source locks, revision checks, leases, deduplication and audit writes remain part of confirmation.

A 50,000-row regression test verifies a cached worker can claim a valid lease within the five-second database statement deadline. Queue profiling and the application change are local follow-up, not a production-tuning claim.

The queue-only intermediate full run finished in 140.355 s, but that preceded the header-currency correction. The final financially reconciled run finished in **188.571 s**, with regression tests also running and default single-worker settings. The accepted run must not be replaced by the faster but financially incomplete intermediate result.

## Actual browser generation and download observations

The final exact-file acceptance used a real local frontend/API/isolated database. Measured preview generation was 471.6 ms for one day, 510.5 ms for a week and 551.2 ms for a month.

| Download | Button-to-file time |
|---|---:|
| Single-day PDF | 1,022.6 ms |
| Single-day Excel | 1,015.4 ms |
| Single-day HTML | 815.9 ms |
| Weekly HTML | 1,016.9 ms |
| Monthly Excel | 1,211.2 ms |

Not every format was downloaded for every period in this final run; the table reports actual recorded combinations. Other period/format coverage comes from separate earlier API evidence, not fabricated final browser timings.

All three selected populated periods contained the same 9,477 arrival records because the file arrived in one upload on 3 December. They are date-range integration checks, not three different real-data volume benchmarks. The records' original transaction dates are a separate field.

## Honest treatment of navigation results

The initial warm SPA fixture benchmark recorded Dashboard 43.3 → 76.2 ms, Transactions 42.7 → 72.0 ms, Cases 77.1 → 74.0 ms, Import 43.2 → 34.8 ms and Settings 34.4 → 27.1 ms. These mixed results do not support “all navigation became faster.”

The final real local Uploaded navigation observations were Dashboard 92.2 ms, Transactions 219.8 ms, Needs Review/alerts route 990.3 ms and Settings 46.8 ms to data-ready UI. They have a different fixture/environment and should not be used as a direct before/after comparison.

## Reproduction entry points and lessons

Existing commands, documented here for explanation rather than executed in this task:

```bash
# From frontend/
npm test
npm run lint
npm run build

# From backend/, with its Python environment active
python -m pytest tests

# From backend/test-support/
npm test
```

Benchmark/support entry points include `backend/scripts/benchmark_report_ranges.py`, `backend/scripts/benchmark_transaction_page.py`, `backend/test-support/expo-queue-profile.mjs` and `backend/test-support/expo_acceptance_local.py`. They should be understood and configured for isolated data before running; this documentation does not initiate them.

I can explain performance work as a sequence of defining the boundary, recording a baseline, finding unnecessary work, preserving semantics and measuring again. The most useful result is a reproducible improvement with its limits, not the smallest number from unrelated runs.
