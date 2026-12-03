# Cases and collaboration

## The feature and my contribution

Cases organize work that needs more investigation than a single alert review. They connect a transaction or alert to an assignee, a team, discussion, evidence, activity and a governed closure process.

I built the initial advanced workflow frontend in `1bc6a50` and refined case layouts/interaction in later UI commits. The original case/SLA backend was implemented by my teammate in `0ce368f`.

My `0620abb` commit added backend and frontend case collaboration: participants, discussion improvements, associated notifications and permission-aware controls. This is a specific extension to the shared case system, not a claim that I built the original evidence scanner, object storage or complete SLA subsystem.

## Why collaboration needed its own permissions

Giving every person who helps on a case full assignee powers would make the workflow difficult to govern. A colleague may need to read discussion, contribute a message and attach evidence without changing the case's status or requesting closure.

The implementation therefore distinguishes the assigned owner, the manager and an active collaborator. A collaborator grant also depends on current team membership. Leaving the team must remove access even if an old participant record still exists.

## Lifecycle and state

The case model includes `OPEN`, `INVESTIGATING`, `ESCALATED`, `RESOLVED`, `RESOLUTION_REQUESTED` and `CLOSED`. Different API operations and database checks enforce who can make a transition; the diagram is a simplified explanation of the closure branch, not an exhaustive list of every allowed transition.

```mermaid
flowchart LR
    Work[Assigned case work] --> Request[Auditor requests closure]
    Request --> Decision[Supervisor or Admin decision]
    Decision -->|approved| Closed[Closed case]
    Decision -->|rejected| Continue[Continue case work]
    Collaborator[Same-team collaborator] --> Discussion[Read, discuss and add evidence]
```

The case's current state is stored alongside separate assignment, discussion, evidence and activity records. History explains the transition; the current state makes the queue usable.

## Implementation files

| Area | Files |
|---|---|
| Case list/detail | [`Cases.jsx`](../../frontend/src/pages/Cases.jsx), [`CaseDetail.jsx`](../../frontend/src/pages/CaseDetail.jsx) |
| Collaboration | [`CasePeople.jsx`](../../frontend/src/components/CasePeople.jsx), [`CaseDiscussion.jsx`](../../frontend/src/components/CaseDiscussion.jsx) |
| Case data models | [`caseModel.js`](../../frontend/src/cases/caseModel.js), [`caseAdapter.js`](../../frontend/src/adapters/caseAdapter.js) |
| API client | [`casesService.js`](../../frontend/src/services/casesService.js) |
| Backend | [`api/cases.py`](../../backend/app/api/cases.py), [`repositories/cases.py`](../../backend/app/repositories/cases.py) |
| Database | [`20261201130000_case_collaboration.sql`](../../backend/migrations/20261201130000_case_collaboration.sql) |

The stack is React, the shared fetch client, FastAPI/Pydantic, repository RPC calls and Supabase PostgreSQL. Browser notifications and the authenticated update stream help refresh the case interface after relevant changes.

## Participant relationships

```mermaid
erDiagram
    transactions ||--o{ audit_cases : investigated_by
    alerts o|--o{ audit_cases : may_start
    audit_teams o|--o{ audit_cases : scopes
    user_profiles ||--o{ audit_cases : assigned_owner
    audit_cases ||--o{ case_participants : grants_collaboration
    user_profiles ||--o{ case_participants : participates
    audit_cases ||--o{ case_comments : discussion
    audit_cases ||--o{ case_activity : history
```

`case_participants` records `case_id`, `user_id`, `added_by`, the adding role/time and optional removal actor/time. A partial unique index permits only one active participant row per case/person.

The update trigger permits the single transition to removed status while protecting the rest of the attribution. The row is not silently rewritten into a different grant. The table has RLS enabled; public client roles do not receive direct write access. Governed RPCs perform the operations.

## Live permission checks

`is_case_collaborator(p_actor, p_case)` checks an active Auditor, an active participant row and membership of the case's active team. `can_access_case` combines manager, assignee and collaborator branches.

The migration intentionally leaves assignee/manager checks in status, reassignment and closure operations. Being able to read a case is not equivalent to being allowed to close it.

Relevant endpoints after `/api/v1` include:

| Method/path | Purpose |
|---|---|
| `GET /cases`, `GET /cases/{case_id}` | List/read permitted cases. |
| `POST /cases/{case_id}/participants` | Manager adds an eligible collaborator. |
| `DELETE /cases/{case_id}/participants/{user_id}` | Manager removes a collaborator. |
| `POST /cases/{case_id}/comments` | Record an authorized discussion message. |
| `POST /cases/{case_id}/assignment` | Assign/reassign through manager permission. |
| `POST /cases/{case_id}/closure-request` | Auditor closure request under case-specific checks. |
| `POST /cases/{case_id}/closure-decision` | Supervisor/Admin decision. |
| `POST /cases/{case_id}/evidence` | Upload evidence under access and scanning constraints. |

The route dependencies perform coarse role checks. The database evaluates the actual case/team relationship. A fabricated case ID or a manually issued request cannot bypass those checks merely because a button was hidden in React.

## Discussion and notifications

The collaboration migration extends `add_case_comment` to notify other people on the case. The author is not treated as a new recipient of their own message. Notifications retain resource context so the UI can open the relevant case.

The same milestone extended risk-alert notifications to eligible Auditors whose active audit scopes include a transaction. Those notifications link to the authorized transaction rather than an unassigned alert. This avoids promising a link the recipient cannot open.

`CaseDiscussion` and `CasePeople` present the relationships explicitly. A collaborator is not relabeled as the assignee, and an assignment is not proof that someone performed an investigation.

## Problems and testing

The main engineering problem was permission expansion without unintended powers. Tests in [`case-collaboration.test.mjs`](../../backend/test-support/case-collaboration.test.mjs), [`test_cases.py`](../../backend/tests/test_cases.py) and [`caseCollaboration.test.js`](../../frontend/test/caseCollaboration.test.js) exercise participant operations, access, discussion and UI service behavior.

The migration comments and tests explicitly address same-team membership, removal, role restrictions and unchanged assignee-only actions. The final isolated acceptance suites also exercise case workflow behavior.

Hosted evidence-storage/scanner and two-session EXPO collaboration were not accepted in the final local run because authorized live sessions and storage access were unavailable. Existing production case discussions, assignments and audit history were preserved. There is no verified performance improvement to claim specifically for collaboration.

## What I learned

I can explain collaboration as a set of limited capabilities instead of a single boolean “has access.” Modeling a participant separately from the assigned owner allowed useful teamwork while preserving approval responsibility. I also learned that membership changes must affect authorization dynamically; an old invitation cannot remain an unconditional permanent grant.
