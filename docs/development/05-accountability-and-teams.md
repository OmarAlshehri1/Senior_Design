# Accountability, teams and user management

## My contribution and the shared foundation

I added the accountability/audit-trail frontend in `b12f336`, user and team workflow interfaces in `e15f862`, and notification/security request states in `496c45a`, all on 30 September 2026. These commits created the UI vocabulary and components for review histories, audit events, assignments, access requests and administrative actions.

My teammate implemented the original backend attributed-review/audit-history functions in `c29346d`, preserved review history on reopening in `2e4fefc`, and added team-scoped assignments/activity in `a65e5b7`. Those are shared prerequisites, not my individual backend contribution.

I later refined the connected UI in `552d525` and `416fd1e`, and added audit-scope management in `114b727`. The report work in `c356f3e` also made genuine workflow ownership available to reports. Later uncommitted report corrections further distinguish the assignee from the person who actually performed a review.

## Why the system needs accountability

A risk score says a transaction may need attention. It does not tell a Supervisor who is responsible, who examined it, or what happened after a decision. A single mutable status also loses the sequence of review, reopening and reassignment.

The UI needed to show current state and attributed history together. An assignment is responsibility; a review record is an action; an audit event is evidence that an operation occurred. Treating them as interchangeable would produce misleading activity feeds and performance reports.

## Main frontend areas

| Files | Responsibility |
|---|---|
| [`audit/reviewRecords.js`](../../frontend/src/audit/reviewRecords.js), [`ReviewHistory.jsx`](../../frontend/src/components/ReviewHistory.jsx) | Review action vocabulary and attributed history presentation. |
| [`audit/auditEvents.js`](../../frontend/src/audit/auditEvents.js), [`AuditLog.jsx`](../../frontend/src/pages/AuditLog.jsx) | Event labels, filters and event inspection. |
| [`LoginHistory.jsx`](../../frontend/src/components/LoginHistory.jsx), [`Profile.jsx`](../../frontend/src/pages/Profile.jsx) | Account-related history and profile context. |
| [`AssignmentDialog.jsx`](../../frontend/src/components/AssignmentDialog.jsx), [`AssignmentHistory.jsx`](../../frontend/src/components/AssignmentHistory.jsx) | Choosing an assignee and showing assignment provenance. |
| [`UserManagement.jsx`](../../frontend/src/pages/UserManagement.jsx), [`UserDetail.jsx`](../../frontend/src/pages/UserDetail.jsx) | User/access-request administration. |
| [`TeamActivity.jsx`](../../frontend/src/pages/TeamActivity.jsx), [`TeamActivityFeed.jsx`](../../frontend/src/components/TeamActivityFeed.jsx) | Team workload and activity. |

The original frontend deliberately exposed unavailable service states until backend operations were implemented. Prepared UI should not claim that a role change or approval was saved when no authoritative write occurred.

## Database relationships

```mermaid
erDiagram
    user_profiles ||--o{ review_records : performs
    transactions ||--o{ review_records : receives
    transactions ||--o| transaction_review_states : has_current_state
    user_profiles ||--o{ audit_events : acts
    audit_teams ||--o{ audit_team_memberships : contains
    user_profiles ||--o| audit_team_memberships : belongs_to
    alerts ||--o| alert_assignments : has_current_assignment
    audit_teams ||--o{ alert_assignments : owns_queue
    user_profiles ||--o{ alert_assignments : assigned_to
    alerts ||--o{ alert_assignment_history : records_changes
```

This is a selected relationship diagram from migrations `014_create_reviews_audit_log.sql` and `015_create_teams_assignments.sql`. It omits some actor/profile foreign keys to keep the central model readable. The team-membership table uses the user as its current-membership key; a separate history table records membership changes.

Current state is convenient for fast reads. History is necessary to explain how that state was reached. Those serve different purposes and should not replace each other.

## API integration

All paths below use the `/api/v1` prefix:

| Endpoint | Integration purpose |
|---|---|
| `POST /reviews/{resource_type}/{resource_id}` | Record an authorized review action. |
| `GET /reviews/{resource_type}/{resource_id}` | Read the relevant attributed review history. |
| `GET /audit-events` | Read permitted audit events; restricted to manager roles at the route layer. |
| `GET /users`, `GET /users/{user_id}`, `PATCH /users/{user_id}` | Account administration subject to backend permissions. |
| `GET /access-requests`, `POST /access-requests/{request_id}/decision` | Access-request review. |
| `GET /teams/activity` | Team activity population selected by the backend. |
| `POST /teams/{team_id}/members` | Manage membership through the governed backend operation. |

The implementations are in [`api/accountability.py`](../../backend/app/api/accountability.py), [`api/identity.py`](../../backend/app/api/identity.py) and [`api/teams.py`](../../backend/app/api/teams.py). Frontend models make requests and present results; they do not grant permissions by changing local state.

## Actual reviewer versus assigned owner

Consider this illustrative situation: an alert is assigned to Auditor A, but a permitted Supervisor performs its review. A workload report may count one completed item in A's assigned queue. It should separately credit the Supervisor with one review actually performed.

The current [`employee_performance`](../../backend/app/services/executive_report.py) projection therefore maintains `assigned`, `completed`, `performed` and `remaining` separately. Person IDs are preferred to names; two people with the same name must not be merged into one employee.

The report correction also removes stale completion credit after reopening and does not infer an outcome or identity absent from the saved record. Name-only historical groups are disclosed as not verified individual performance.

That later correction is local follow-up work, rather than an authorship claim supported by a new commit. It is included because it is important to understanding the final implementation.

## Debugging and presentation decisions

I replaced raw event codes with consistent human-readable actions and reused date/reference presentation across history tables. `416fd1e` includes audit-event, date-time and activity-feed changes. This improves comprehension while preserving the original event type and record identifier in the data model.

Administrative actions use explicit request/error/confirmation states. A page cannot equate a button click with a successful account operation. Keyboard-accessible dialogs and clear disabled/unavailable states are part of making sensitive workflows understandable.

Some earlier backend fixes for missing case/vendor/settings events in the audit log were authored by my teammate (`1a983f1`, `74354c3`, `e4e67e3`). I should not use the fact that my audit-log UI displays them to claim I implemented their persistence.

## Testing and validation

My frontend tests include [`audit.test.js`](../../frontend/test/audit.test.js), [`management.test.js`](../../frontend/test/management.test.js), [`authorization.test.js`](../../frontend/test/authorization.test.js) and [`productPolish.test.js`](../../frontend/test/productPolish.test.js). They exercise event models, user/request states, permissions and confirmation behavior.

Later browser tests exercise the connected page shapes with fixtures; SQL/API tests verify role/team denials and attributed operations against isolated data. The final EXPO report does not claim that existing production users, assignments or histories were changed for testing.

No separate performance improvement is established for my early management UI. I should not attach later whole-suite totals to a September commit as if they were measured then.

## What I learned

I can explain why an audit application needs provenance at several levels: current assignment, recorded action and immutable history. A useful performance metric must have a clear definition of who did what. The UI also has to communicate backend uncertainty honestly; a failed request or missing historical field should stay visible instead of being converted into a successful-looking state.
