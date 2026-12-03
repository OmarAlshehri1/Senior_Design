# Identity, roles and assigned data access

## My contribution

I implemented the initial authentication UX and role-aware frontend in `18c25e0`. This included login/access-request flows, account-status presentation, route permissions, navigation and role workspaces. Backend authentication and the first RBAC implementation came later in teammate commit `8e3bcf2`.

My later work crossed the backend boundary. `b4bd0e4` added assigned transaction enforcement for Auditors; `8ad0f18` aligned the UI and its caches with that access model. `114b727` added explicit audit-scope assignments so managers could grant access to transactions, vendors or categories without exposing all organizational data.

## Why the change was needed

Hiding a menu item does not stop a person calling an endpoint directly. Similarly, restricting an alert list is incomplete if a transaction detail route, filter-options response, vendor total or review-history endpoint still reveals organizational data.

The access model needed to answer a precise question: which transaction IDs may this active Auditor read **now**? The answer must change when an assignment is removed, a team changes, or an account is disabled.

## Frontend permissions and account states

[`roles.js`](../../frontend/src/auth/roles.js), [`routeAccess.js`](../../frontend/src/auth/routeAccess.js) and [`navigationConfig.js`](../../frontend/src/auth/navigationConfig.js) define UI permissions. [`AuthorizationProvider.jsx`](../../frontend/src/auth/AuthorizationProvider.jsx) supplies the current identity context.

The frontend distinguishes sign-in state, account status and role. Development Role Preview is a presentation aid; it is not a real authenticated role change. The original frontend plan explicitly preserves this boundary.

Current identity endpoints include `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `GET /api/v1/auth/me` and `POST /api/v1/auth/logout`. Administration and access requests have separate endpoints in [`api/identity.py`](../../backend/app/api/identity.py).

The current API client handles credential refresh, but its complete implementation is shared history. I claim the initial UI/client boundary and the later identity-scoping changes supported by my commits.

## One authoritative grant calculation

```mermaid
flowchart LR
    Identity[Active Auditor identity] --> Grants[auditor_transaction_ids]
    Alerts[Current alert assignments] --> Grants
    Cases[Trusted case assignments] --> Grants
    Explicit[Active transaction/vendor/category grants] --> Grants
    Grants --> Population[Distinct authorized transaction IDs]
    Population --> List[List, filters and count]
    Population --> Detail[Detail and review history]
    Population --> Metrics[Scoped Dashboard and vendor metrics]
```

The grant calculation lives in PostgreSQL. Different endpoint implementations should not each reconstruct a slightly different security rule.

The first access migration, [`20261130220000_auditor_transaction_visibility.sql`](../../backend/migrations/20261130220000_auditor_transaction_visibility.sql), limited Auditor reads to current personal alert assignments and trusted case assignments. Trusted case provenance matters: creating a case for an arbitrary transaction must not become a self-service way to grant oneself access.

The later [`20261201091000_audit_scope_assignments.sql`](../../backend/migrations/20261201091000_audit_scope_assignments.sql) preserves those branches and adds explicit scopes:

- `TRANSACTION`: one referenced transaction.
- `VENDOR`: transactions associated with the referenced vendor in its dataset.
- `CATEGORY`: transactions matching the literal category in the recorded dataset.

The union is distinct, so receiving the same transaction through two grants does not inflate a list total. Vendor/category grants carry dataset context; a matching label in another dataset is not enough.

## Schema and revocation

`audit_scope_assignments` records `auditor_id`, `scope_type`, the appropriate target, `team_id`, the assigning actor and revocation metadata. Foreign keys connect grants to profiles, transactions, vendors, datasets and teams. Type/target constraints ensure exactly the appropriate target shape.

The database functions validate active roles, the manager's team scope and the target. A Supervisor manages Auditors in their own active team; an Admin has the wider management authority defined by the RPC.

Grants are read on each request. Revocation therefore changes subsequent reads without relying on a shared authorization cache. The implementation preserves assignment history rather than silently erasing why access existed.

Current manager APIs in [`api/audit_scope.py`](../../backend/app/api/audit_scope.py) are:

| Method/path after `/api/v1` | Behavior |
|---|---|
| `GET /audit-scope/auditors/{auditor_id}` | Read permitted assignments; an Auditor may read their own. |
| `POST /audit-scope/auditors/{auditor_id}` | Assign a validated scope. |
| `DELETE /audit-scope/assignments/{assignment_id}` | Revoke the selected grant. |
| `GET /audit-scope/targets` | Search assignable targets within manager authority. |

The API's role dependency rejects ineligible callers early, while the database still enforces the detailed rule. `AssignmentInput` forbids extra fields and rejects blank/control-character targets.

## Preventing secondary information leaks

[`auditor_transactions.py`](../../backend/app/repositories/auditor_transactions.py) is deliberately fail-closed. It calls `read_auditor_transactions` with the actor ID, validates the shape and enriches only the returned authorized rows. An unavailable scoped query does not fall back to an unscoped list.

An actual detail-read guard is:

```python
if not result['items']:
    return None  # No processing/evaluation/explanation lookup on denied or unknown IDs.
```

Scoring can depend on other transactions. For assigned-only readers, free-form explanations, matching record IDs and raw historical evidence could reveal transactions outside their grant. `_restricted_evidence` retains a small numeric/boolean evidence allowlist and marks the response as restricted.

[`private_response.py`](../../backend/app/services/private_response.py) supplies private response behavior, including no-store semantics where applied. The frontend's [`identityScope.js`](../../frontend/src/auth/identityScope.js) keys cache ownership by mode, user ID, effective role and account status. This is cache isolation, not permission enforcement.

## Testing and known evidence limits

The `b4bd0e4` commit message records 103 authorization-focused checks and all 75 SQL tests passing at that milestone. Its full backend result was **601 passed with three pre-existing feed-worker failures**, reproduced from untouched HEAD. I should not call that historical full run clean.

Its local query plans were inspected with 50,000 unrelated transactions and 5,000 unrelated cases; no new indexes were added for that patch. These are local plan checks, not a production scalability guarantee.

Useful tests are [`test_auditor_transaction_scope.py`](../../backend/tests/test_auditor_transaction_scope.py), [`auditor-transactions.test.mjs`](../../backend/test-support/auditor-transactions.test.mjs), [`test_audit_scope.py`](../../backend/tests/test_audit_scope.py), [`audit-scope.test.mjs`](../../backend/test-support/audit-scope.test.mjs) and [`assignedWorkBrowser.test.js`](../../frontend/test/assignedWorkBrowser.test.js).

They cover denials, revocation, disabled accounts, cross-team access, assigned unions and frontend behavior. Final hosted EXPO account acceptance was blocked by missing authorized sessions; isolated passing tests are not a substitute for that journey. Current production migration application is handled separately and is not asserted here.

## What I learned

I can explain authorization as a data-selection rule rather than a collection of hidden buttons. The useful security boundary is the actor-bound query used consistently by lists, details, counts and derived metrics. I also learned to consider evidence fields and caches: data can leak through an explanation or an old page even when the primary table appears restricted.
