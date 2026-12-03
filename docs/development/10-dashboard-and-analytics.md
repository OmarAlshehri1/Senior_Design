# Dashboard and analytics

## My contribution

I built the early Dashboard in `cb649a8` after correcting preview risk/data consistency in `9eb8b02`. The first authoritative backend analytics implementation was my teammate's `5437085`; later dataset-aware category fixes also came from shared backend work.

My December contributions include the dashboard/analytics experience in `114b727`, dataset/source refinements in `e5d2aab`, import handoff improvements in `e44b9e0`, role-based work progress in `6b2c009`, case-progress visualization in `cede08b`, and the isolated demonstration layer in `35422a2`.

## What the dashboard needs to communicate

The dashboard has two different questions to answer:

1. What is the assessed risk and processing state of the visible transaction population?
2. What audit work is assigned, completed, remaining or overdue for this role?

Those should not be collapsed into one progress percentage. Automated processing, rule evaluation, risk classification, human review and case closure describe different events.

## Authoritative sections and frontend models

Important files are [`Dashboard.jsx`](../../frontend/src/pages/Dashboard.jsx), [`DashboardSections.jsx`](../../frontend/src/dashboard/DashboardSections.jsx), [`dashboardModels.js`](../../frontend/src/dashboard/dashboardModels.js), [`RiskTrendChart.jsx`](../../frontend/src/dashboard/RiskTrendChart.jsx) and [`dashboardService.js`](../../frontend/src/services/dashboardService.js).

The frontend adapts backend aggregates instead of calculating organizational totals from whichever page happens to be loaded. Category responses are validated: counts must be nonnegative safe integers, high-risk counts cannot exceed category totals, and the category sum must match the declared population.

Category selection uses the actual category value. `null` has an explicit Uncategorized meaning rather than being confused with a literal string label. This prevents a UI label from changing database filter semantics.

Charts are custom React/SVG/CSS presentation. This differs from the native editable Excel charts in exports; the dashboard does not depend on an external frontend chart package in the reviewed manifest.

## APIs and database functions

All endpoints use `/api/v1`:

| Endpoint | Purpose and scope |
|---|---|
| `GET /dashboard/summary` | Authoritative totals; Auditor reads use permitted transaction scope. |
| `GET /dashboard/categories` | Category population with consistent counts. |
| `GET /dashboard/amount-bands` | Organization-level amount bands; Admin/Supervisor only. |
| `GET /dashboard/work-progress` | Organization, team or own work depending on identity. |
| `GET /analytics?period=30_DAYS` | Manager analytics with supported 7/30/90-day periods. |

The route layer is [`api/analytics.py`](../../backend/app/api/analytics.py), backed by [`repositories/analytics.py`](../../backend/app/repositories/analytics.py). Database functions derive population from the active dataset and actor, rather than trusting a role string supplied by the browser.

The earlier amount-band migration `20261202090000_dashboard_amount_bands.sql` groups fixed amount intervals, retains unscored counts and excludes other currencies from the dataset-currency bands. It does not add USD and SAR into one financial figure. The later design replaced that dashboard card slot with work progress; the endpoint's existence does not mean it is still the main visible card.

## Role-based work progress

My [`20261202120000_dashboard_work_progress.sql`](../../backend/migrations/20261202120000_dashboard_work_progress.sql) supplies a read-only aggregate. It keeps alert reviews and cases separate.

| Role | Dashboard population |
|---|---|
| Admin | Organization alert and case work; includes unassigned alerts. |
| Supervisor | Own active team's work and per-member summaries. |
| Auditor | Personally assigned alerts and cases. |

[`WorkProgressCard.jsx`](../../frontend/src/dashboard/WorkProgressCard.jsx) chooses the title and navigation target for the role. It does not choose the backend population. `adaptWorkProgress` checks that the returned scope matches the expected role and validates internal arithmetic.

For team members, assigned reviews must equal reviewed plus remaining reviews. Case state counts must sum to the case total. Overdue counts cannot exceed the relevant open population. Invalid aggregates produce an unavailable state instead of a plausible-looking chart.

There is a subtle vocabulary distinction: the dashboard queue calls an assigned ACTIVE alert “in review,” while detailed reporting avoids claiming that assignment alone proves work has started. When explaining the product, I should identify the metric definition instead of treating every “in review” label as a recorded human action.

## Demonstration progress without changing genuine reviews

`35422a2` introduced [`20261202150000_expo_demo_review_layer.sql`](../../backend/migrations/20261202150000_expo_demo_review_layer.sql). It stores EXPO progress in `expo_demo_alert_reviews`, separately from `alerts`, `alert_assignments`, `review_records` and `audit_events`.

```mermaid
flowchart TD
    Real[Real alert state and assignments] --> Progress[Dashboard progress aggregate]
    Demo[Isolated EXPO demonstration table] -->|only eligible unassigned active alerts| Progress
    Progress --> Counts[Combined display plus separate demo counts]
    Real --> Workflows[Alerts, review history and authorization]
    Real --> Reports[Genuine workflow reporting]
```

The overlay applies only to an ACTIVE alert with no genuine assignment row. A real assignment/review takes precedence. Rows must refer to marked EXPO demonstration accounts in their team. The RPC returns demonstration counts separately, even when the dashboard shows combined progress.

The overlay is not used to grant transaction access or create real review history. Professional reports exclude it. A dashboard demonstration therefore cannot be used as evidence that employees completed actual audit work.

## Request races and perceived responsiveness

[`useAuthoritativeResource.js`](../../frontend/src/dashboard/useAuthoritativeResource.js) lets sections load independently, reject obsolete responses and retain same-key data during refresh. The bounded cache has at most 50 entries and includes the signed-in user ID; session changes clear it.

This improves return navigation without creating an unbounded shared cache of audit data. Request keys still need to describe the queried population; identity isolation alone cannot make a wrongly keyed cache correct.

The local navigation measurements were mixed: some pages improved and some became slower in the sampled runs. I should describe the stale-while-refresh behavior as a design decision, not claim a universal speedup. Exact figures are in [the performance document](14-testing-debugging-and-performance.md).

## Tests and lessons

Tests include [`dashboardIntelligence.test.js`](../../frontend/test/dashboardIntelligence.test.js), [`dashboardBrowser.test.js`](../../frontend/test/dashboardBrowser.test.js), [`test_analytics.py`](../../backend/tests/test_analytics.py), [`dashboard-work-progress.test.mjs`](../../backend/test-support/dashboard-work-progress.test.mjs), [`expo-demo-review-layer.test.mjs`](../../backend/test-support/expo-demo-review-layer.test.mjs) and [`expo-demo-population.test.mjs`](../../backend/test-support/expo-demo-population.test.mjs).

They cover arithmetic, roles, current assignments, overdue cases and isolation of demonstration state. Large-file Uploaded Dashboard checks ensure a recent page does not become a false full-population risk distribution.

I can explain a dashboard metric by naming its numerator, denominator, scope and time basis. I also learned that demonstration data should have its own persistence and attribution rules. Keeping it separate is more reliable than trying to remember which apparently real review records were only for a presentation.
