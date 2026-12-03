# Final EXPO acceptance and the remaining limits

## What this final stage covers

This stage follows my committed EXPO workflow/report improvements through `c356f3e` and includes later local report, Excel and acceptance follow-up. The final saved acceptance report is dated 3 December 2026, Riyadh time.

The goal was to test the application as a user would experience it, including the actual requested SME workbook, import processing, reports, responsive views and the AI Model cleanup. The record must distinguish what actually ran from what lacked access.

The final follow-up remains uncommitted in the reviewed workspace. These results describe the project development record; they do not establish a new personal Git attribution or a completed production release.

## Exact file and environment

The file was **SME_Retail_Expenses_Purchases_Dataset.xlsx**, not the separate 10k alternative in the repository. Saved evidence identifies its SHA-256 as:

```text
1ef608ac9fe2c37c76c8734ce52bf93fcda36f87bbf13cd42a13abb9ceda1123
```

The integrated local run used the production frontend build, HTTP FastAPI, all repository SQL migrations in a fresh isolated PGlite database and real worker stages. A synthetic local Admin authentication context was substituted. This is stronger than a fixture-only browser test but is still not an authenticated production run.

No real EXPO account was created, edited or reset for the local run. Production financial records, cases, assignments, demonstration progress and audit history were not changed.

## Actual data reconciliation

| Check | Result |
|---|---|
| Imported/source records | 9,477 |
| Company-profile vendor count | 18 |
| Company-profile median | SAR 9,671.40 |
| Exact workbook numeric XML total | SAR 111760103.81000000007170 |
| Displayed total | SAR 111,760,103.81 |
| Final import-to-automatic-Dashboard observation | 188.571 s |

Every record's identifier, amount, vendor, category and Riyadh timestamp was reconciled through the actual HTTP list endpoint against the original workbook/XML. This was not a comparison between two copies of a replacement fixture.

The profile analysis returned the same output before/after the UI cleanup. Its user-visible observation was 2.761 s, including paced presentation steps.

## Correct processing does not imply complete scoring

This source lacked verified actor/approval, registry/history and model context. The resulting controls remained `NOT_EVALUATED` and the model reason remained `MODEL_CONTEXT_INCOMPLETE`.

The acceptance did not invent identities, approval limits, risk scores or alerts to turn a successful import into a fraud-detection demonstration. The Uploaded Dashboard therefore distinguishes processed jobs from evaluated controls.

The source's report detail schedule includes eligible failed-control or Medium/High findings. This particular file produced no eligible findings under the available context, so empty Transactions/Alerts/Team detail sections are expected. Full source population and currency aggregates still include all 9,477 records.

The final workbook from this exact-file run is not the same sample as the rich mixed-workflow/large-period premium workbook fixtures. The latter establish nine-chart layout coverage; the actual-file workbooks only render charts justified by their unscored population.

## Defects corrected during acceptance

| Observed defect | Local correction | Evidence/coverage |
|---|---|---|
| AI upload area had unnecessary format/example instructions. | Compact upload area, Company profile analysis label and model-unchanged tooltip. | Parser/profile output retained; native browser screenshots and existing tests. |
| Large import worker used an inefficient plan cached against an empty queue. | Refresh derived statistics after a large atomic import. | Controlled claim measurement and 50k queue regression test. |
| `amount_sar` mapped the number but left canonical currency empty. | Header-validated `amount_currency` plus provenance, without overriding explicit currency fields. | Valid/invalid mapping tests and exact financial reconciliation. |
| More than 2,000 uploaded rows caused recent activity to disappear. | Retain first page for recent rows and avoid partial-population risk estimates. | Large-file browser test and actual 9,477-row navigation. |
| “Evaluated” implied controls ran when only jobs completed. | Use Processed where that is the actual metric. | Updated browser assertions and source-state inspection. |
| Users tab labels/count badges overlapped at 390 px. | Wrap tabs and prevent label shrinkage. | Recaptured mobile screenshot. |

The source list for this stage is preserved in [`changed-files.txt`](../evidence/expo-acceptance/changed-files.txt). It distinguishes this stage from earlier already-dirty application files.

## Browser and export coverage

The real local Uploaded journey exercised Dashboard, Transactions, pagination, transaction detail, Needs Review, Reports and source-selection controls. Report checks included single day, week, month, an empty day, optional times, future dates and reversed ranges.

Actual downloaded artifacts include single-day PDF/Excel/HTML, weekly HTML, monthly Excel and empty/custom-time HTML samples. All three pages of the actual PDF and its HTML were inspected. The single-day/monthly workbooks were opened in native Microsoft Excel across all six sheets; their meaningful native donuts were inspected.

A separate fixture-based sweep captured 17 major component views at 1440, 1024 and 390 px, with no page overflow/runtime exceptions in the saved final result. Those component screenshots are explicitly not authenticated production workflow evidence.

The hosted public login page rendered and the real health endpoint returned 200. Observed login rendering was 1.542 s and health about 772 ms. No credentials were submitted, so this proves availability of those public surfaces only.

## What remained blocked

| Hosted journey | Why it could not be accepted |
|---|---|
| Admin end-to-end monitoring and management | No authorized production login/session. |
| Real transaction presets through cross-session notification delivery | No authenticated hosted demonstration context. |
| Existing Supervisor/Auditor EXPO workflows | No authorized role sessions; existing accounts were preserved. |
| Case collaboration and harmless evidence upload/download | Live case authorization, storage and scanner access unavailable. |
| Connected reports and real current team ownership | Production state could not be read through an authorized session. |
| Production migration compatibility/application | No authenticated database/CLI access in that acceptance stage. |

The evidence records no matching signed-in application browser tab and no available authenticated Supabase CLI session. It does not expose credential contents. Migration status may change under the separate migration task; this document does not claim to inspect or override that work.

## Preservation and final checks

The active model artifact matched HEAD. Four approved PDF renderer source hashes matched the start of the Excel-only work. No model retraining or approved PDF redesign was performed during that stage.

The saved final totals are 662 backend, 451 frontend and 117 SQL tests passing, plus lint/build/diff checks. One frontend helper module is included in the runner count. Scratch databases and local test processes were cleaned up after evidence capture.

The key artifacts are:

- [Comprehensive HTML acceptance report](../evidence/expo-acceptance/acceptance-report.html).
- [Plain-text acceptance report](../evidence/expo-acceptance/acceptance-report.txt).
- [Acceptance manifest](../evidence/expo-acceptance/acceptance-manifest.json).
- [Actual single-day PDF](../evidence/expo-acceptance/downloads/single-day.pdf).
- [Actual single-day Excel](../evidence/expo-acceptance/downloads/single-day.xlsx).
- [Actual monthly Excel](../evidence/expo-acceptance/downloads/monthly.xlsx).

## What I learned from this record

The technical lesson I can explain is that final acceptance often finds problems at the boundaries: a header carries meaning the mapping did not preserve, a queue changes size after its plan was cached, or a page uses a partial list as if it were a full population.

I should say **local integrated acceptance completed with explicit hosted blockers**, rather than say the whole production EXPO was signed off. Accurate limits are part of explaining engineering work well, especially in an audit system.
