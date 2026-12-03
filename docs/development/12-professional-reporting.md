# Professional reporting, date ranges and workflow accuracy

## My contribution and the shared reporting foundation

I built the original Reports frontend in `14b528a` and continued report UI refinements through October and December. My teammate implemented the original daily report backend (`bf0ffb7`), scheduling (`2a713a1`), first formatted Excel download (`447ccd3`) and scoped business memoranda (`3e3f765`), including subsequent Gemini/PDF work.

My `c356f3e` commit added professional executive report projections, export improvements, workflow-context/detail/range migrations, compact date-range selection and measured transaction/export performance work.

The later comprehensive report correction, saved-report layout refinements and shared professional PDF renderer were still uncommitted local follow-up. They are described here because they define the final reviewed implementation, but their individual authorship is not established by a new Git commit.

## Why the reports needed more work

A report can be technically downloadable and still fail its audit purpose. The issues documented in the saved reports included incomplete detailed appendices, excessive raw evidence, insufficient workflow attribution, cluttered Excel output and expensive generation.

The initial December executive report summarized a small number of significant records. The later quality correction removed the two-/three-page and eight-record detail caps for the required comprehensive schedules. Low-risk normal records can remain aggregated in PDF, but eligible findings must not silently disappear.

## Report families and snapshot behavior

There are different reporting paths:

| Report family | Population and persistence |
|---|---|
| Business report | Authorized connected transactions selected by transaction timestamp; immutable saved document. |
| Uploaded-source report | Source/team-authorized receipt arrivals; exports obtain a fresh source snapshot using the selected filters. |
| Legacy daily operational report | Existing UTC-day scheduling/report contract, separate from the new range interface. |

The immutable business snapshot is important. Reopening an old report should not silently recalculate it from today's owners or scores. Access is checked again before reading/downloading, but its saved document remains the report that was created.

Conversely, an Uploaded export is not claimed to be the exact same saved object as a preview generated earlier. It uses the same selected boundaries and scope with a fresh read.

```mermaid
sequenceDiagram
    participant UI as Reports UI
    participant API as Business report API
    participant SQL as Authorized source RPC
    participant Store as business_reports
    participant Export as HTML/PDF/Excel renderer
    UI->>API: POST period and report labels
    API->>SQL: Actor-bound population and workflow context
    SQL-->>API: Authorized source snapshot
    API->>Store: Save prepared immutable document
    API-->>UI: Summary presentation
    UI->>API: Download saved report ID and format
    API->>Store: Reauthorize and read same snapshot
    API->>Export: Render stored document
    Export-->>UI: File response
```

## Core files and responsibilities

| Files | Responsibility |
|---|---|
| [`BusinessReports.jsx`](../../frontend/src/components/BusinessReports.jsx), [`Reports.jsx`](../../frontend/src/pages/Reports.jsx) | Generation, saved report library, preview and downloads. |
| [`ReportPeriodFields.jsx`](../../frontend/src/reports/ReportPeriodFields.jsx), [`reportPeriod.js`](../../frontend/src/reports/reportPeriod.js) | Compact date/time interface and Riyadh boundaries. |
| [`api/business_reports.py`](../../backend/app/api/business_reports.py) | Validated requests, authorization, saved-report routes and format dispatch. |
| [`business_reports.py`](../../backend/app/services/business_reports.py) | Snapshot document construction and report services. |
| [`executive_report.py`](../../backend/app/services/executive_report.py) | Business-facing workflow/performance projections. |
| [`professional_report_pdf.py`](../../backend/app/services/professional_report_pdf.py) | Current comprehensive PDF layout shared by report paths. |
| [`feed_report_document.py`](../../backend/app/services/feed_report_document.py) | Converts complete eligible source detail and full aggregates into the common document shape. |
| [`feed_summary_report.py`](../../backend/app/services/feed_summary_report.py), [`api/feed_review.py`](../../backend/app/api/feed_review.py) | Uploaded summary/detail and exports. |

The technology stack includes Python, FastAPI/Pydantic, PostgreSQL RPCs, Decimal arithmetic, ReportLab for PDF and openpyxl for Excel. HTML content is escaped rather than accepting evidence text as trusted markup.

## Dates: inclusive calendar selection, exclusive wire end

The user selects **From Date** and **To Date**, with a collapsed **Time range (optional)** section. Blank times include the full selected days. The browser uses native date inputs with a Riyadh-today maximum and rejects future or reversed values. The backend validates again with timezone-aware boundaries.

The API interval is half-open: `start <= timestamp < end`. For a full 3 December 2026 report in Riyadh:

```json
{
  "period_start": "2026-12-02T21:00:00.000Z",
  "period_end": "2026-12-03T21:00:00.000Z"
}
```

The UI selected one inclusive calendar day, but the exclusive endpoint is next midnight. A record exactly at the endpoint belongs to the next report, preventing double counting across adjacent periods.

A supplied End Time is exclusive; it is not automatically increased by a minute. Optional Start/End values still describe one continuous interval, not a repeated daily time window across multiple dates.

[`normalize_report_period`](../../backend/app/services/report_periods.py) rejects missing/naive boundaries, end-before-start and dates beyond the current Riyadh calendar day. It allows the rest of today's selected day, rather than requiring end to be before the present instant.

Saved report labels preserve historical exact intervals. A legacy UTC-day report should not be relabeled as a different Riyadh full day merely to shorten its display.

## APIs

| Method/path after `/api/v1` | Purpose |
|---|---|
| `POST /reports/business?view=summary` | Generate/save a report and return a lightweight presentation. |
| `GET /reports/business` | Paginated authorized saved-report library. |
| `GET /reports/business/{report_id}` | Read full or summary view of the saved document. |
| `GET /reports/business/{report_id}/download?format=xlsx` | Render authorized saved PDF/Excel/HTML. |
| `GET /feed-review/summary` | Lightweight authorized source summary. |
| `GET /feed-review/summary/download?format=pdf` | Complete eligible source export for the same selected filters. |

Business routes are restricted to Admin/Supervisor, with database scope checks beneath the route layer. `view=summary` omits the heavy `evidence` field from the response; it does not delete it from storage or from authorized full downloads.

The source detail RPC rejects exports exceeding 50,000 eligible findings instead of silently truncating. The preview's small schedule must not be mistaken for full export coverage.

## Database integration and ordered prerequisites

My committed migrations add:

1. `20261203120000_business_report_workflow_context.sql`: genuine assignment/review/case context.
2. `20261203121000_feed_report_detail.sql`: detailed source export function separated from the lightweight preview.
3. `20261203122000_report_date_ranges.sql`: range source function and updated saved-report period constraints.

The later local `20261203140000_comprehensive_report_context.sql` enriches reviewer/team identities, original source timestamps, rules, closure identity and risk aggregates. It checks expected predecessor definitions and fails on drift.

These reporting migrations do not rewrite financial transaction values or create human review outcomes. This record does not claim the production ledger was inspected or the migrations were applied. Another task is handling migration verification/execution.

## Workflow accuracy

The current projections distinguish current assignee from actual reviewer. Completed assigned reviews measure the assigned queue; reviews performed credit the actor saved on the review. Person IDs prevent same-name employees from being merged. Missing historical IDs or roles remain disclosed.

Reopening clears current completion. For source exceptions, the current CLOSED state obtains completion identity from the applicable latest CLOSE event, even if a later note exists. A note must not erase who closed the exception.

EXPO demonstration overlays are excluded from genuine report performance. Current case/review states may post-date the selected transaction cohort; the system does not reconstruct every workflow state as it stood at the historical period end.

Amounts remain separated by currency. “Rule-flagged value” is not asserted to be fraud loss, and an incomplete source context is not changed into a low-risk result to make charts look complete.

## Complete detail and visual validation

The quality-correction evidence records a 1,200-transaction synthetic sample retaining all 480 Medium/High records and 240 relevant cases. Its PDF grew from a five-page baseline to 57 pages because complete detail was required.

The 30,000-transaction monthly sample retained all 3,000 HIGH records, with normal LOW transactions aggregated, producing 253 pages. This is a completeness result, not a speed improvement. Very long cell text may be abbreviated in printable PDF rows while full detail remains in Excel.

All 393 pages across eight corrected/API PDFs and 14 baseline pages were rasterized and visually inspected according to the saved quality report. That is saved evidence from the earlier task, not a new visual inspection in this documentation task.

Relevant tests include [`test_business_reports.py`](../../backend/tests/test_business_reports.py), [`test_professional_reports.py`](../../backend/tests/test_professional_reports.py), [`test_report_periods.py`](../../backend/tests/test_report_periods.py), [`business-reports.test.mjs`](../../backend/test-support/business-reports.test.mjs), [`feed-report-detail.test.mjs`](../../backend/test-support/feed-report-detail.test.mjs) and [`reportRangesBrowser.test.js`](../../frontend/test/reportRangesBrowser.test.js).

Tests cover range boundaries, authorization, same-name employees, different reviewers/assignees, late/reopened reviews, full IDs, formula-safe content and all eligible rows. The Excel-only redesign later preserved the approved PDF renderer hashes.

## Performance and what I learned

Initial export optimization removed repeated expensive worksheet row access and reused styles. The report preview also gained an explicit lightweight projection. Detailed measurements and their limits are in [the performance document](14-testing-debugging-and-performance.md).

I can explain a report as a reproducible data product: population, time basis, authorization, snapshot behavior, detail coverage and presentation must agree. A short attractive PDF is not an improvement if it removes required findings, and a fast preview cannot justify a truncated export.
