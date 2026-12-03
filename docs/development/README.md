# My Senior Design development record

This is my technical record of working on **Continuous Auditing System for SMEs in the Retail Sector Using Real-Time Transaction Monitoring**, team M004. It covers the first repository commit on 31 August 2026 through the final local EXPO improvements reviewed on 3 December 2026, in Riyadh time.

I want to remember how the system developed, which decisions I made, and how to explain my contribution without taking credit for my teammate's work. These documents are based on Git history, implementation files, tests, and saved verification reports. They are not a reconstruction of conversations or a claim that every local change has reached production.

## Read by area

| Document | What it helps me explain |
|---|---|
| [01 — History and contribution evidence](01-history-and-contribution-evidence.md) | My chronological contribution, ownership boundaries, reverted work and how to verify the attribution. |
| [02 — Application foundation and frontend architecture](02-application-foundation.md) | React/Vite setup, service boundaries, state, styling, routing and accessibility. |
| [03 — Transactions, alerts and audit-rule presentation](03-transactions-alerts-and-rules.md) | Consistent risk presentation, list filtering, pagination, readable identifiers and detail loading. |
| [04 — Identity, roles and assigned data access](04-identity-and-data-access.md) | Authentication UX, permission navigation, backend enforcement and revocable audit scopes. |
| [05 — Accountability, teams and user management](05-accountability-and-teams.md) | Attributed reviews, audit history, assignment workflows and administration. |
| [06 — Cases and collaboration](06-cases-and-collaboration.md) | Case lifecycle, collaborators, discussion, notifications, evidence and closure permissions. |
| [07 — Vendors, settings and operational presentation](07-vendors-and-settings.md) | Vendor monitoring UX, filter integration, settings and consistent date/reference display. |
| [08 — Real transactions and live notifications](08-live-transactions-and-notifications.md) | Replacing simulated updates with real processing and keeping the UI synchronized. |
| [09 — Company imports and data workspaces](09-company-imports-and-workspaces.md) | Mapping, validation, exact amounts, import processing and Connected/Uploaded navigation. |
| [10 — Dashboard and analytics](10-dashboard-and-analytics.md) | Authoritative summaries, role-specific work progress, chart models and isolated demonstration data. |
| [11 — AI evidence and company profile analysis](11-ai-model-and-company-profile.md) | Explaining model evidence accurately and parsing company history without retraining the active model. |
| [12 — Reporting and date ranges](12-professional-reporting.md) | Immutable business snapshots, range boundaries, workflow attribution, PDF/HTML and API integration. |
| [13 — Six-sheet Excel redesign](13-six-sheet-excel-redesign.md) | Workbook consolidation, native charts, retained evidence and actual Microsoft Excel visual QA. |
| [14 — Testing, debugging and performance](14-testing-debugging-and-performance.md) | Test layers, reproducible failures, measured improvements and limits of benchmark evidence. |
| [15 — Final EXPO acceptance and remaining limits](15-final-expo-acceptance.md) | Exact-file testing, final UI corrections, local outcomes and blocked hosted journeys. |
| [16 — Interview preparation](16-interview-preparation.md) | Evidence-backed ways to describe my work and answer follow-up questions. |

## How ownership is described

**My committed contribution** means the relevant change appears in a non-merge commit authored by Omar Alshehri. Both author identities used for my commits were reviewed; email addresses are intentionally omitted here. A merge performed by me does not establish that I implemented its contents.

**Shared system context** describes functionality my work relies on, especially backend foundations authored by `lili-BADR-ilil`. I use that Git identity rather than infer a personal name. Where we both changed a feature, the documents explain the earlier foundation and my later change separately.

**Local EXPO follow-up** means the current working tree and saved evidence support the implementation, but the change is not yet attributed to me by a commit. These sections use neutral wording rather than an unsupported first-person authorship claim. They include the latest comprehensive report correction, premium Excel redesign and final acceptance fixes.

Git authorship is evidence of recorded responsibility, not proof that a person wrote every line without assistance. These documents do not infer hours worked, private discussions, or an individual learning experience from a commit message. The learning sections state technical lessons I can explain from the implementation.

## Evidence and timing

The main implementation baseline reviewed was commit `c356f3e`, with existing uncommitted follow-up work. Source links refer to the working tree; commit hashes identify historical milestones. Later changes, including migrations being handled separately, can make deployment status differ from this record.

Evidence should be read in order of scope:

1. Source and unit tests explain intended behavior and edge cases.
2. Isolated SQL/API tests verify real functions against disposable data.
3. Browser fixtures verify interaction and layout, with substituted API responses.
4. Local integrated acceptance uses the real frontend/backend and isolated database.
5. Hosted checks prove only the specific remote behavior actually exercised.

A build passing does not prove a report looks correct in Excel. A successful health endpoint does not prove three-role production workflows. A missing model score does not mean low risk. These distinctions matter throughout the documents.

## Important existing records

- [Original frontend history](../FRONTEND_IMPLEMENTATION_PLAN.md): useful for September/early October milestones; its status statements are historical.
- [Backend implementation plan](../BACKEND_IMPLEMENTATION_PLAN.md): the shared backend's development history.
- [API contract](../API_CONTRACT.md): compare against the current routes before using it as an exact endpoint reference.
- [Initial EXPO readiness](../evidence/expo-readiness/qa-report.txt): initial range/export and performance measurements.
- [Report quality correction](../evidence/report-quality-correction/final-report.txt): complete detailed reports, replacing earlier short appendices.
- [Premium Excel verification](../evidence/excel-premium/verification.txt): the later six-sheet workbook and native visual QA.
- [Final local EXPO acceptance](../evidence/expo-acceptance/acceptance-report.txt): exact-file results, final fixes and remaining hosted blockers.

Older reports can describe intermediate layouts. For example, the earlier 13/15-sheet exports were superseded by the six-sheet redesign. Test totals also belong to their recorded runs; they should not be added together as if each run covered different tests.

## Documentation boundaries

This documentation task creates Markdown files only in this directory. It does not alter application code, run migrations, access production records, commit, push or deploy. No credentials, tokens, account passwords or connection strings are reproduced. Migration execution belongs to the separate task handling it.
