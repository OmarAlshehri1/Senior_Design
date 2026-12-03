# Explaining my contribution in technical interviews

These are evidence-backed talking points, not a script claiming experiences Git cannot prove. I should choose the story relevant to the interview and be ready to open its source or commit. First-person statements below concern my committed work; local follow-up is labeled separately.

## A short project explanation

> Our team built a continuous auditing application for retail SMEs. It combines accounting-control results and anomaly scoring, then gives auditors a workflow for reviewing transactions, alerts and cases. I built the initial React application and much of its user experience. Later I contributed backend changes for server filtering, assigned transaction access, audit-scope management, case collaboration, dashboard progress and report generation. My teammate implemented much of the original rules, scoring, persistence and ingestion foundation.

This names a clear personal scope while preserving the shared nature of the system. It is supported by the contribution ledger, not just the repository owner or merge history.

## Story 1: preparing a frontend for real integration

**Situation:** I started with a usable preview dashboard before live backend integration was ready.

**My work:** I separated API services, adapters, configuration and errors in `fbfea89`, after establishing the monorepo/API contract in `94867ee`.

**Technical explanation:** Pages consume domain-shaped objects rather than raw transport payloads. Services own endpoints; adapters interpret fields; the shared client owns query encoding and transport errors. Unsupported operations have explicit unavailable states.

**Result I can claim:** The repository has these boundaries and their tests. The first connected transaction integration was my teammate's `108f7aa`, so I should explain my preparation and later refinements without claiming that integration commit.

**Useful follow-up:** Why not fetch directly inside every component? Because that couples rendering to response shape, repeats error logic and makes a backend change affect many pages.

Read [application foundation](02-application-foundation.md).

## Story 2: fixing assigned transaction authorization

**Situation:** Auditor transaction reads needed to follow current assignments rather than expose a broad dataset through secondary endpoints.

**My work:** `b4bd0e4` added actor-bound backend reads; `8ad0f18` aligned frontend identity/cache behavior; `114b727` added explicit transaction/vendor/category scopes.

**Technical explanation:** A PostgreSQL grant function defines the distinct authorized transaction-ID population. List, count, filter, detail, review and metric paths derive from it. Denials do not fall back to unscoped reads. Historical evidence is redacted for assigned-only readers where it could expose unrelated records.

**Result I can claim:** The access commit records 103 focused checks and 75 SQL tests passing, with local plans checked against 50,000 unrelated transactions and 5,000 unrelated cases. Its full backend run still had three documented pre-existing feed-worker failures.

**Useful follow-up:** Why is a hidden button insufficient? A client can call an endpoint directly, and leaks may occur through totals, filters, evidence or cached results.

Read [identity and access](04-identity-and-data-access.md).

## Story 3: adding collaboration without giving everyone owner powers

**Situation:** Cases needed contributors beyond the assigned owner.

**My work:** `0620abb` added participant persistence/RPCs, UI controls and discussion notifications on top of the shared case subsystem.

**Technical explanation:** An active same-team collaborator can read, discuss and attach evidence, while assignee/manager checks still govern status and closure actions. Removal and team changes affect authorization dynamically.

**Result I can claim:** The implementation and isolated SQL/API tests establish those capabilities and denials. Final hosted two-session collaboration and evidence storage were not verified in the last acceptance run.

**Useful follow-up:** Why a participant table instead of an array on the case? It preserves grant/removal attribution, supports active uniqueness and gives authorization a clear relational model.

Read [cases](06-cases-and-collaboration.md).

## Story 4: replacing a simulation with real transaction processing

**Situation:** The early presentation demo did not prove the backend processing path.

**My work:** `5f0ec55` replaced it with API-backed input submission; later commits improved preflight and notifications.

**Technical explanation:** Presets provide inputs, never predetermined scores. The frontend checks field presence and model currency, sends the transaction and displays the authoritative result. An uncertain creation request is not blindly retried by the feature service.

**Result I can claim:** The runtime integration and automated tests exist. An isolated pipeline test persisted a genuine risk/alert result. I should not turn that into a claim that all four presets were verified end to end on production in the final run.

Read [live processing](08-live-transactions-and-notifications.md).

## Story 5: optimizing an export without losing data

**Situation:** Excel generation became slow as the report population grew.

**My committed work:** `c356f3e` includes executive workbook and performance changes.

**Technical explanation:** Remove repeated quadratic worksheet access, reuse styles, avoid redundant passed-control detail, and send a lightweight summary to the browser while retaining full authorized evidence for exports. Transaction enrichment also parallelizes independent saved reads and skips unnecessary fallback context.

**Result I can claim:** The initial isolated 7,000-row Excel observation changed from 117.477 s to 2.495 s. The controlled transaction route median changed from 267.2 ms to 74.6 ms. Neither number is a hosted SLA.

**Important qualification:** Later complete-detail reports do more work; their timings are separate. The final six-sheet redesign is locally complete but uncommitted, so its individual authorship cannot be established from Git yet.

Read [reporting](12-professional-reporting.md), [Excel](13-six-sheet-excel-redesign.md) and [performance](14-testing-debugging-and-performance.md).

## Story 6: separating demonstration data from audit history

**Situation:** The EXPO needed visible progress without recording fake human review decisions.

**My work:** `35422a2` added a separate demonstration review layer and tests.

**Technical explanation:** The overlay applies only to eligible unassigned active alerts, reports demonstration counts separately and yields to genuine work. It does not change alert workflow records or transaction access. Professional reports exclude it.

**Result I can claim:** The schema/functions and isolated tests implement that separation. I cannot claim any final production account population or migration application from the local evidence alone.

Read [dashboard](10-dashboard-and-analytics.md).

## Local follow-up stories: describe the status precisely

The following are useful technical examples, but were still uncommitted at review:

- Actual Excel visual QA found label, legend and layout defects that a successful file-open test missed. The final six-sheet samples were inspected in native Microsoft Excel.
- The 9,477-row file exposed header currency loss. Explicit source-backed mapping and provenance fixed it without adding a generic default currency.
- A cached empty-queue query plan made worker claims slow after a large insert. Statistics refresh changed a controlled claim from 4,590.72 ms to 1.67 ms; the accepted financially correct full import took 188.571 s locally.
- Large-file recent activity was restored without claiming that its first page represented full-population risk.

I can explain the implementation and evidence while saying these are final local project improvements, rather than attributing them to a commit that predates them.

## Questions I should be ready to answer

| Question | Evidence-backed answer direction |
|---|---|
| Did you build the AI model? | Explain my evidence/profile UI; identify teammate-owned training/scoring foundations. |
| What is the hardest authorization detail? | Consistent actor-bound population across lists, details, aggregates and evidence. |
| What makes a report reproducible? | Saved snapshot, explicit population/time basis, full IDs and reauthorization. |
| How did you test Excel? | Structural/data tests plus actual Microsoft Excel visual inspection. |
| What would you improve next? | Finish authorized hosted three-role/storage/notification acceptance and verify production migration state through its separate process. |
| What did not work the first time? | Reverted October experiment, documented stale test adapters, queue plan and actual-file currency defect; avoid inventing an incident narrative. |
| How do you know an optimization helped? | Same defined boundary, baseline, changed work, post-change measurement and disclosed environment. |
| Why use half-open report intervals? | Adjacent reports include boundary records once; selected calendar days still read naturally. |

## Claims I should avoid

I should not say I built the entire backend, trained every model, wrote every passing test, deployed all final changes, achieved production latency guarantees, or completed every hosted EXPO journey. None of those follows from the reviewed evidence.

The stronger explanation is specific: what I changed, why the existing behavior was insufficient, how I preserved authorization/data accuracy, what passed, and what still needed verification.
