# Six-sheet Excel redesign and native visual QA

## Status and attribution

The six-sheet redesign is complete in the reviewed local working tree. Both `mixed-workflow.xlsx` and `large-period.xlsx` were generated, opened in actual Microsoft Excel 16.109.3 on macOS at 100% zoom, and visually checked across all six worksheets and all nine native charts in each workbook.

This redesign is **local follow-up work**, not yet supported by a separate authored commit. My `c356f3e` commit establishes earlier executive workbook/export work, but it should not be cited as if it already contained the final six-sheet design.

The approved PDF design was preserved during the Excel-only task. Earlier uncommitted PDF changes already present in the workspace are distinct from that preservation claim.

## Why the redesign was necessary

The intermediate workbook had 15 worksheets. Data existed, but the charts, positioning, typography and information hierarchy were not acceptable. Opening without a Python error did not demonstrate that Excel rendered it well.

The requirement was to consolidate the workbook without losing financial details, evidence, review outcomes or cases. The first worksheet also needed to behave like an enterprise dashboard rather than a collection of randomly positioned objects.

The original workbook was inspected in native Excel before editing and preserved in [`before/mixed-workflow.xlsx`](../evidence/excel-premium/before/mixed-workflow.xlsx).

## Final workbook structure

| Sheet | Main content and consolidation |
|---|---|
| Dashboard | Report period/header, aligned KPIs, currency totals and five summary charts. |
| Risk Analysis | Risk/control analysis, currency/supplier summaries, findings/actions, workflow sections and control detail. |
| Transactions | Authorized transaction schedule with readable references, full IDs and relevant assessment detail. |
| Alerts & Reviews | Coherent alert/review schedule preserving ownership, actual reviewer, outcome, completion and linked context. |
| Team Performance | Assigned/completed/performed/remaining reviews, completion ratios, cases and team summaries. |
| Cases | Case state, owner, outcome, dates, overdue information and linked identifiers. |

The consolidation map is saved in [`verification.txt`](../evidence/excel-premium/verification.txt). It includes the earlier Significant Findings, Medium & High Risk, Review, Currency, Supplier, Control and Workflow schedules. Consolidation changes their organization; it does not make all detail universally available when a source workflow never stored it.

## Implementation

The main exporter is [`executive_workbook.py`](../../backend/app/services/executive_workbook.py). [`feed_summary_workbook.py`](../../backend/app/services/feed_summary_workbook.py) adapts the Uploaded-source path to the common layout. Shared business projections are in [`executive_report.py`](../../backend/app/services/executive_report.py), with source conversion in [`feed_report_document.py`](../../backend/app/services/feed_report_document.py).

An actual constant fixes the contract:

```python
SHEETS = [
    'Dashboard', 'Risk Analysis', 'Transactions',
    'Alerts & Reviews', 'Team Performance', 'Cases'
]
```

The implementation uses openpyxl tables, styles, conditional formatting and native chart objects. A `_Design` helper handles text, section bands, KPI cards, formatted schedules and chart sources. This keeps formatting decisions consistent across worksheets instead of styling each sheet independently.

## Dashboard and chart layout

The dashboard uses a light grey background, white panels, navy headings and teal accents. Risk colors stay consistent: green for Low, amber for Medium and red for High. Gridlines are hidden.

Charts occupy a consistent two-column layout, with table sections placed outside chart regions. The meaningful mixed/large examples contain:

| Sheet | Native editable charts |
|---|---|
| Dashboard | Risk donut, alert severity, review progress, control violations, case status. |
| Risk Analysis | Control analysis and multi-day risk trend. |
| Team Performance | Employee workload and completion. |

Horizontal bars are used where names/control labels need room. Dimensions, font sizes, titles and legends are coordinated. Empty data is not represented with invented observations or meaningless zero-series charts.

Chart helper data is in collapsed/hidden `Risk Analysis` columns AA:AB. It remains accessible and editable without adding a seventh helper sheet. The native objects refer to workbook ranges; they are not screenshots embedded as charts.

## Tables and cell types

Schedules have titles, period/context descriptions, summary cards where relevant, section bands, alternating row colors, native table filters and frozen headings. Number, percentage and date formats are chosen by field meaning.

Excel text must also be safe. An actual implementation extract is:

```python
cell = ws.cell(row, col, value)
if isinstance(value, str):
    cell.data_type = 's'
```

This keeps imported text literal rather than interpreting a formula-like vendor or note as a formula. The code also rejects strings beyond Excel's cell capacity and schedules beyond the row limit instead of quietly omitting content.

Dates are converted for the report's Riyadh presentation. Imported exact decimal strings remain available in source detail columns, while display formatting does not add different currencies together.

The full transaction/alert/case identifiers remain in detail columns. Chart name abbreviations and compact transaction references affect display only; complete employee names and IDs remain in the tables.

## Workflow and data integrity

The Alerts & Reviews schedule keeps the current assigned auditor separate from the actual reviewer. Team Performance counts assigned reviews, completed assigned reviews, actual reviews performed and remaining work separately. Completion with no assigned denominator stays unavailable rather than becoming a fabricated 100%.

Cases retain their recorded status and ownership. Demonstration overlays do not become genuine employee performance. If the Uploaded workflow has team assignment but no individual owner/case data, the workbook states that limitation.

Connected workbooks retain their authorized transaction schedule. Uploaded findings exports retain all eligible rule-failed or Medium/High detail plus complete population aggregates; normal or unscored source cohorts can remain aggregated. “Six sheets” is a structural promise, not a claim that every source produces six populated tables.

## Defects found by native Excel inspection

The saved QA record lists fixes for truncated categories, crowded legends, missing trend-axis labels, smoothed trend interpolation, fractional completion labels, narrow performance headings and numbers-stored-as-text flags on dashboard totals.

An earlier export task had also found an Excel repair prompt caused by overlapping table and worksheet filters. That defect illustrates why reading an XLSX ZIP or loading it with openpyxl is insufficient visual/compatibility acceptance.

The final checks inspected full sheet/detail regions, not just the first screen of the Dashboard. Charts can look acceptable at one zoom and still clip names or collide with content elsewhere.

## Verified workbooks and results

| Sample | Transactions | Alerts | Cases | Control observations | Employees | Charts | Local build time |
|---|---:|---:|---:|---:|---:|---:|---:|
| mixed-workflow | 20 | 12 | 4 | 14 | 5 | 9 | 0.155 s |
| large-period | 1,200 | 720 | 240 | 800 | 5 | 9 | 1.319 s |

These are one-run synthetic snapshot build measurements, not hosted button-to-download latency. The mixed workbook preserves EUR 7,530.00, SAR 8,783.25 and USD 8,786.75 separately. The large workbook preserves EUR 620,200.00, SAR 619,800.00 and USD 620,000.00 separately.

The empty sample has zero charts. A no-alert sample has only the two charts supported by its data. This conditional behavior is expected.

Evidence and deliverables:

- [Mixed-workflow workbook](../evidence/excel-premium/mixed-workflow.xlsx).
- [Large-period workbook](../evidence/excel-premium/large-period.xlsx).
- [Native screenshot gallery](../evidence/excel-premium/screenshots.html).
- [Sample counts, hashes and timings](../evidence/excel-premium/manifest.json).
- [Full verification record](../evidence/excel-premium/verification.txt).

## Testing and lessons

[`test_premium_workbooks.py`](../../backend/tests/test_premium_workbooks.py) and [`workbook_helpers.py`](../../backend/tests/workbook_helpers.py) verify the workbook structure and data schedules. The recorded Excel milestone had 657 backend tests passing; six workbook checks were repeated after the last amount-format correction. Later final acceptance recorded a larger suite separately.

Coverage includes empty/no-alert periods, large snapshots, Uploaded workflows, exact decimals, formula-safe text, complete narratives and authorization regressions. Native Excel inspection supplies the visual evidence those tests cannot provide.

The lesson is that export engineering combines a data contract and a document layout. A successful file write proves neither completeness nor usability. Consolidation requires a mapping from every old schedule, and visual QA needs the actual application that users will use to open the file.
