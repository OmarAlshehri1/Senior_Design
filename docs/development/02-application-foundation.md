# Application foundation and frontend architecture

## My contribution and why it mattered

I added the initial React dashboard in `097398e` on 20 September 2026, then established the shared project structure and API contract in `94867ee`. The application needed a usable monitoring interface before the backend integration was ready. Starting with coherent preview data let me build and test the workflows without pretending that the browser was already connected to an operational accounting system.

My later integration preparation is recorded in `fbfea89`. That commit introduced the API client, transaction/alert adapters, service modules, environment validation and a real-time transport boundary. It made the frontend easier to connect without rewriting every page around raw HTTP responses.

The FastAPI starter in the foundation commit is my contribution; the later persistence, audit engine, model and authentication implementations are shared backend work, largely authored by `lili-BADR-ilil`.

## How the application is arranged

```mermaid
flowchart TD
    Browser[React application] --> Routes[React Router and permission guards]
    Routes --> Pages[Monitoring and workflow pages]
    Pages --> Models[Hooks and domain models]
    Models --> Services[Domain services]
    Services --> Client[Shared fetch client]
    Client --> API[FastAPI /api/v1]
    API --> Repositories[Repository and RPC layer]
    Repositories --> DB[Supabase PostgreSQL]
    API --> Pipeline[Validation, rules and model scoring]
    API --> Stream[Authenticated WebSocket updates]
    Stream --> Browser
```

The diagram describes runtime responsibilities, not exclusive ownership. My main early responsibility was the browser side and the contract across the API boundary.

### Route-level UI

[`App.jsx`](../../frontend/src/App.jsx) composes the application routes. Files under `pages/` handle route-level work, while `components/` contains reusable elements such as tables, dialogs, status indicators and the application shell.

The reason for separating pages from reusable components is practical. The Transactions page owns query/filter state; a transaction table should concentrate on presenting rows and actions. That makes it possible to reuse table presentation without duplicating a page's data-loading logic.

### Domain modules and services

The frontend has separate areas for `auth/`, `audit/`, `assignments/`, `management/`, `notifications/`, `cases/`, `vendors/`, `analytics/`, `model/` and `workspace/`. They hold vocabulary, pure helpers or state transitions relevant to a domain.

Services isolate endpoints, and adapters translate backend payloads into UI models. For example, [`transactionsService.js`](../../frontend/src/services/transactionsService.js) calls `/transactions`, while [`transactionAdapter.js`](../../frontend/src/adapters/transactionAdapter.js) interprets the response. A page does not need to know every backend field spelling.

An actual service boundary is:

```js
list: async (options = {}) => adaptTransactionCollection(
  await client.get('/transactions', options)
)
```

The configured client supplies the API base URL. This relative path represents `/api/v1/transactions` under the normal backend configuration.

### Request handling

[`apiClient.js`](../../frontend/src/services/apiClient.js) centralizes query encoding, JSON parsing, authorization headers, normalized errors and binary downloads. The current client also coordinates session refresh. Its current refresh behavior was developed across shared integration changes; my original `fbfea89` commit establishes the client boundary, not authorship of every later line.

The current implementation coalesces concurrent refresh attempts and checks session ownership before saving renewed credentials. That prevents an old request from restoring a session after the user has signed out or switched accounts.

I kept unsupported service operations explicit in the early frontend. A disabled or unavailable operation is more useful than a UI that reports success without a backend write. That decision is recorded in the original frontend implementation plan.

## State and asynchronous behavior

[`AppContext.jsx`](../../frontend/src/context/AppContext.jsx) provides shared application state and refresh signals. Dedicated hooks handle paginated resources and dashboard sections rather than making one context own every request.

[`usePagedResource.js`](../../frontend/src/hooks/usePagedResource.js) connects an external paginated resource to React using `useSyncExternalStore`. The underlying state machine handles cancellation, request ordering, filters and page correction. Dashboard resources use a separate hook that can retain the last authoritative result during a same-scope refresh.

This is useful because cancelling a fetch alone is not enough. A substituted transport or a response already in flight can still finish. Request sequence checks stop an older response from replacing a newer query result.

## Visual system and accessibility

I refreshed the frontend in `a0b6d55`, refined responsive behavior in `4dc7b5a`, `0d766a2` and `eee7fb3`, and later reorganized the visual experience in `9de2d31`. The current styles are separated into tokens, base, shell, component and page styles under [`styles/`](../../frontend/src/styles/).

The goal was consistent behavior across an application with dense tables, dashboards and management forms. Shared spacing, status colors, card surfaces and button styles reduce the number of one-off layout fixes.

I added overlay keyboard accessibility in `7ce6fdd`. [`useOverlayFocus.js`](../../frontend/src/accessibility/useOverlayFocus.js) and [`focusManagement.js`](../../frontend/src/accessibility/focusManagement.js) handle:

- Initial focus when an overlay opens.
- Tab and Shift+Tab wrapping inside the active overlay.
- Escape handling.
- Inert background content.
- Restoring focus to the opener after close.

The hook cleans up listeners, timers, animation frames and temporary inert states. Accessibility work here is behavior, not just an `aria-label` on a button.

## Routing and the deployment correction

My `485a914` commit fixed the Vercel production routing configuration, including [`vercel.json`](../../frontend/vercel.json) and Vite setup. The patch removed the earlier GitHub Pages redirect workaround and configured the SPA for the intended host. That is evidence of a routing/configuration correction, not a measured uptime claim.

The later deployment-trigger commits `71ca4a0` and `d81279c` do not establish implementation of new product features. I keep them in the history ledger but do not use them as feature ownership evidence.

## Technologies and important files

| Technology/file | Role |
|---|---|
| React 19, React DOM | Component rendering and state/hooks. |
| React Router 7 | Application navigation and route composition. |
| Vite 8 and React plugin | Local development, production bundling and preview. |
| Plain CSS and custom SVG | Visual system and many application charts/icons. |
| Browser `fetch`, `AbortController`, `Intl` | HTTP, request cancellation and consistent formatting. |
| Node's built-in test runner | Pure JavaScript and browser-support tests. |
| Oxlint | Frontend lint checks. |
| [`config/env.js`](../../frontend/src/config/env.js) | Validates public frontend integration configuration. |
| [`services/integrationError.js`](../../frontend/src/services/integrationError.js) | Stable integration error vocabulary. |

These versions describe the reviewed package manifests. They should not be projected back onto the initial September commit, when dependencies could differ.

## Testing and what I learned

The early foundation did not have a documented historical test total. `9eb8b02` introduced formal risk tests; `fbfea89` added adapter, client, environment and real-time contract tests. Later tests cover request ordering, permissions, layout and actual browser interaction.

Useful entry points include [`apiClient.test.js`](../../frontend/test/apiClient.test.js), [`adapters.test.js`](../../frontend/test/adapters.test.js), [`integrationFoundation.test.js`](../../frontend/test/integrationFoundation.test.js) and [`realtime.test.js`](../../frontend/test/realtime.test.js).

The main lesson I can explain is that architecture is about change boundaries. A stable service and adapter layer allowed the system to move from preview data to backend-owned results. A shared component system helped the interface stay coherent as the number of workflows increased. Neither abstraction removes the need to inspect actual behavior in the browser.
