# Real transaction processing and live notifications

## How my contribution evolved

I added an initial presentation demo in `84ecfe7` and refined it in `46dc62b`. I then replaced that simulation with real transaction processing in `5f0ec55`. The later implementation submits to the actual transaction API and displays the backend's returned assessment rather than manufacturing a local result.

I improved the notification and alert experience in `cc2932d`, added risk-warning/UI behavior in `114b727`, and extended collaboration-related notifications in `0620abb`. The underlying alert pipeline, persisted notification subsystem and original WebSocket backend were shared foundations authored by my teammate.

## Why a real processing flow was needed

A demonstration that only inserts a fake browser row cannot prove validation, accounting controls, model scoring, persistence or alert delivery. It also risks confusing a preset's intended scenario with the engine's actual result.

The replacement flow accepts inputs, performs a preflight check, makes an explicit API request, then renders the returned transaction and assessment. The presets describe inputs. They do not dictate the score or force an alert.

```mermaid
sequenceDiagram
    actor Presenter
    participant UI as LiveTransactionDialog
    participant API as FastAPI transactions
    participant Engine as Validation/rules/model
    participant DB as PostgreSQL
    participant Feed as Authenticated update stream
    Presenter->>UI: Choose preset and inspect inputs
    UI->>UI: Input readiness and currency preflight
    UI->>API: POST /api/v1/transactions
    API->>Engine: Process accepted input
    Engine->>DB: Persist assessment through configured path
    API-->>UI: Authoritative transaction result
    DB-->>Feed: Backend-triggered invalidation/notification path
    Feed-->>UI: Refresh permitted REST resources
```

The configured backend processing mode determines persistence details. The diagram does not claim that every deployment uses the opt-in durable processing path or that a frontend POST itself provides atomicity.

## Input model and preflight

[`LiveTransactionDialog.jsx`](../../frontend/src/components/LiveTransactionDialog.jsx) owns the interaction, while [`liveTransaction.js`](../../frontend/src/services/liveTransaction.js) contains payload building, presets, input readiness and error wording.

The current presets are Routine payment, Above approval limit, Unregistered supplier and Multiple control issues. They supply vendor identity, amount, currency, invoice, creator/approver identities, approval limit, role and timestamp where needed.

`liveInputReadiness` mirrors the required field presence for five controls: segregation of duties, approval limits, duplicate payments, invoice splitting and ghost vendors. It cannot establish that history or vendor-registry context exists; the backend makes those decisions.

The active Payments model is USD-bound. The form defaults to USD and preflight warns about an incompatible currency. This avoids a presenter's accidental missing AI score, while preserving the backend's right to reject or leave unsupported context unscored.

The stored ID includes EXPO provenance and a randomized suffix. A short `TR-` display reference is separate from that ID. An explicit duplicate-ID error is shown rather than silently overwriting an existing transaction.

## Submission and ambiguous failures

The actual service method includes:

```js
async process(payload) {
  const started = now();
  const transaction = await client.post('/transactions', payload);
  const responseTimeMs = now() - started;
  return { transaction, responseTimeMs };
}
```

`responseTimeMs` measures the client request boundary, not a server-only scoring benchmark. Network delay and response delivery are included.

The service does not add a generic automatic retry for uncertain transaction creation. Its error message explains that the transaction may have been saved and asks the user to check the ID before retrying. The shared API client separately supports a specific retry after successful authentication refresh; “single submission” should not be misrepresented as “the transport can never repeat a request under any circumstance.”

## Notifications are persisted facts

[`notificationFeed.js`](../../frontend/src/notifications/notificationFeed.js) presents records returned by the notification API. It does not derive a new notification just because a browser transaction has a high score.

The first successful response establishes a baseline. Only later unseen unread IDs count as fresh arrivals. This prevents opening the application from producing a toast for every historical notification.

Badge text is based on the backend unread count, capped visually at `99+`. Resource links are generated only for known types and IDs, and are checked against route access. A risk warning also uses the notification type, not a fabricated local score.

The warning selection keeps a visible HIGH warning from being downgraded by a later MEDIUM arrival. Text labels accompany colors, so priority is not communicated through color alone.

## Refreshing without flooding the API

The invalidation coalescer runs the first refresh immediately. Additional events inside its default 800 ms window collapse into a trailing refresh. That reduces repeated requests during a burst without imposing an artificial initial wait.

[`liveConnection.js`](../../frontend/src/services/liveConnection.js) distinguishes connecting, authenticated connected, reconnecting and offline states. The interface shows “Live” only after the server authenticates the socket. A stale page is not presented as a healthy stream.

[`realtimeService.js`](../../frontend/src/services/realtimeService.js), AppContext refresh signals and page-specific resources work together to fetch authoritative REST data after an update. Toasts and temporary row highlighting are presentation aids; the stored backend record remains authoritative.

Relevant REST endpoints are `GET /api/v1/notifications`, `PATCH /api/v1/notifications/{notification_id}/read` and `POST /api/v1/notifications/read-all`. Current stream behavior is implemented in [`alert_stream.py`](../../backend/app/services/alert_stream.py) and the real-time service.

## Validation and limitations

My test areas include [`liveTransaction.test.js`](../../frontend/test/liveTransaction.test.js), [`liveTransactionBrowser.test.js`](../../frontend/test/liveTransactionBrowser.test.js), [`liveNotifications.test.js`](../../frontend/test/liveNotifications.test.js) and [`liveNotificationsBrowser.test.js`](../../frontend/test/liveNotificationsBrowser.test.js). Backend stream tests cover event handling and payload behavior.

The final readiness evidence includes a real isolated import-to-rule/model/risk/persisted-alert path with all five rules evaluated and three failed. Its approximately 0.098 s observation belongs to that local synthetic pipeline, not every live preset or hosted notification delivery.

Final hosted cross-session preset-to-notification acceptance remained blocked by unavailable authorized sessions. Browser fixture coverage and backend tests support the implementation but do not prove that external network delivery occurred during the final EXPO run.

## What I learned

I can explain the difference between a demonstration of UI behavior and a demonstration of real processing. I also learned to treat live events as prompts to revalidate authoritative data, and to handle uncertain writes carefully. A smooth experience should not hide an offline connection or invent a successful audit result.
