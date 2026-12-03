# Vendors, settings and operational presentation

## My contribution

I contributed the vendor workflow frontend as part of `1bc6a50`, then refined vendor profiles, filtering and presentation in `dc368a4`, `552d525`, `9de2d31` and later assigned-access UI work. My teammate implemented the original governed vendor monitoring backend in `b9a9072`.

I built the initial Settings frontend in `b1d0663`, prepared its service integration in `fbfea89`, and refined its validation/presentation in later commits. Persistent organization-name management was my teammate's `d8ec2b2` contribution.

I also centralized readable dates and references, notably in `416fd1e`. Those helpers affect many operational pages and are useful engineering work in their own right.

## Vendor monitoring and why it is governed

A vendor profile combines transaction activity, monitoring status and permitted workflow actions. “Unknown vendor” in an accounting control is not the same thing as a person manually adding a vendor to a watchlist or blocking it.

The UI must communicate the distinction between a request and an approved change. The backend permits different stages for different roles: an Auditor can request watchlisting; a Supervisor can request blocking; governed decisions and monitoring changes use the relevant manager authority.

Important frontend files include [`Vendors.jsx`](../../frontend/src/pages/Vendors.jsx), [`VendorProfile.jsx`](../../frontend/src/pages/VendorProfile.jsx), [`VendorActions.jsx`](../../frontend/src/components/VendorActions.jsx) and [`vendorsService.js`](../../frontend/src/services/vendorsService.js).

Backend integration is in [`api/vendors.py`](../../backend/app/api/vendors.py) and [`repositories/vendors.py`](../../backend/app/repositories/vendors.py). Current endpoints after `/api/v1` include:

| Endpoint | Purpose |
|---|---|
| `GET /vendors` | Authorized, filtered vendor collection. |
| `GET /vendors/filter-options` | Filter options appropriate to the current reader. |
| `GET /vendors/{vendor_id}` | Vendor profile and permitted activity. |
| `POST /vendors/{vendor_id}/watchlist-requests` | Auditor request. |
| `POST /vendors/{vendor_id}/block-requests` | Supervisor request. |
| `POST /vendors/requests/{request_id}/decision` | Governed decision. |
| `POST /vendors/{vendor_id}/monitoring` | Authorized monitoring-state change. |

The database relates vendor records and their workflow to the underlying dataset and transaction/vendor identifiers. My later authorization work ensures Auditor-facing metrics do not reveal unassigned transactions through a vendor aggregate. The shared vendor subsystem remains the foundation for these views.

## Server filters and readable tables

My `9de2d31` contribution included vendor list API/repository changes and `20261031090000_ux_list_filters.sql`. These changes belong to the same correctness problem as transaction lists: a server total and filtered rows must describe the same population.

I improved table presentation without replacing real identifiers. Full transaction IDs remain routing/API keys even when a vendor profile shows a compact transaction reference. A detail row should remain traceable after being copied into an audit discussion or report.

## Settings and request states

[`Settings.jsx`](../../frontend/src/pages/Settings.jsx), [`utils/settings.js`](../../frontend/src/utils/settings.js) and [`settingsService.js`](../../frontend/src/services/settingsService.js) separate UI validation from persistence.

Early frontend settings were not a backdoor for changing the backend's authoritative scoring thresholds. The backend owns risk calculation. Likewise, a form label saying “saved” must follow a successful supported backend operation, rather than just a local state update.

My later source-workspace UI places Connected/Uploaded selection in Settings. That choice controls the population presented by supported pages, not the user's permissions. The backend still authorizes the selected source independently. [The import/workspace document](09-company-imports-and-workspaces.md) explains this boundary.

## Dates are not all timestamps

Operational data includes both calendar dates and real instants. Converting every string through JavaScript `Date` can shift a calendar date or silently interpret a timestamp in the browser's local zone.

[`dateTime.js`](../../frontend/src/utils/dateTime.js) keeps these cases distinct:

```js
export const DISPLAY_TIME_ZONE = 'Asia/Riyadh';

// Calendar dates never enter Date or timezone conversion.
export function formatDateOnly(value) {
  const parts = calendarParts(value);
  return parts
    ? `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`
    : UNAVAILABLE_DATE;
}
```

This is an extract from the actual implementation. `calendarParts` validates month lengths and leap years. Explicit timestamp offsets are formatted in Riyadh; missing/unknown offsets remain “Unknown timezone.” RFC 3339 `-00:00` is treated as unknown rather than as a trustworthy UTC declaration.

[`DateTime.jsx`](../../frontend/src/components/DateTime.jsx) reuses this presentation in transaction, review and activity views. There are separate UTC helpers where an existing contract needs them.

This does not imply every input form uses the same time handling. For example, the live transaction form accepts a local wall-clock value and converts it to an instant. Report ranges explicitly construct Riyadh boundaries. Their distinctions are documented in their feature areas rather than hidden behind a broad “all dates are identical” claim.

## Validation and what I learned

Relevant tests include [`settings.test.js`](../../frontend/test/settings.test.js), [`dateTime.test.js`](../../frontend/test/dateTime.test.js), [`dateTimeRendering.test.js`](../../frontend/test/dateTimeRendering.test.js), [`test_list_filters.py`](../../backend/tests/test_list_filters.py) and [`uiRemediation.test.js`](../../frontend/test/uiRemediation.test.js).

The final browser sweeps inspected Settings and vendor-related page presentation with fixture APIs. Final hosted vendor decisions and organization settings were not changed for acceptance. No standalone latency improvement is established for my vendor/settings UI.

The lesson I can explain is that presentation can change meaning. A timezone assumption, a combined currency amount, an abbreviated ID used as a key or a request shown as an approved action can all make a technically working interface wrong. Shared presentation helpers reduce those inconsistencies, while backend checks preserve the authoritative workflow.
