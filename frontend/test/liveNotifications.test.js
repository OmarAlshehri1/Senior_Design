import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import {
  createInvalidationCoalescer, createNewNotificationDetector, describeUnread, formatUnreadBadge,
  liveToastContent, notificationPresentation, notificationRoute,
} from '../src/notifications/notificationFeed.js';
import { arrivedIds } from '../src/utils/arrivals.js';
import { liveConnectionStatus } from '../src/services/liveConnection.js';
import { createPagedResource } from '../src/utils/pagedResource.js';
import { createNotificationService } from '../src/notifications/notificationService.js';

const note = (id, fields = {}) => ({ id, type: 'SYSTEM_NOTICE', priority: 'NORMAL', title: `Title ${id}`, message: `Message ${id}`, timestamp: '2026-11-30T09:00:00Z', readAt: null, resourceType: null, resourceId: null, ...fields });

let vite;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    plugins: [react()], appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] } });
});
after(async () => { await vite?.close(); });

test('unread badge comes only from the backend count: hidden at zero, exact to 99, then 99+', () => {
  for (const value of [0, -3, Number.NaN, null, undefined, '5']) assert.equal(formatUnreadBadge(value), null);
  assert.equal(formatUnreadBadge(1), '1');
  assert.equal(formatUnreadBadge(42), '42');
  assert.equal(formatUnreadBadge(99), '99');
  assert.equal(formatUnreadBadge(100), '99+');
  assert.equal(formatUnreadBadge(1500), '99+');
  assert.equal(describeUnread(0), 'No unread notifications');
  assert.equal(describeUnread(1), '1 unread notification');
  assert.equal(describeUnread(150), '150 unread notifications');
});

test('notification service exposes backend unread_count and read endpoints', async () => {
  const calls = [];
  const service = createNotificationService({
    get: async (path, options) => { calls.push(['GET', path, options?.query]); return { items: [note('a'), note('b', { readAt: 'x' })], unread_count: 312 }; },
    patch: async (path) => { calls.push(['PATCH', path]); return { id: 'a', readAt: '2026-11-30T10:00:00Z' }; },
    post: async (path) => { calls.push(['POST', path]); return { updated: 1 }; },
  });
  const listed = await service.listNotifications({ query: { page: 1, page_size: 100 } });
  assert.equal(listed.unreadCount, 312, 'never recomputed from the visible page');
  assert.equal((await service.markNotificationRead('a/b')).readAt, '2026-11-30T10:00:00Z');
  await service.markAllNotificationsRead();
  assert.deepEqual(calls.map(([method, path]) => [method, path]), [['GET', '/notifications'], ['PATCH', '/notifications/a%2Fb/read'], ['POST', '/notifications/read-all']]);
});

test('first authoritative response is the baseline; later refreshes report only new unread IDs', () => {
  const detector = createNewNotificationDetector();
  assert.equal(detector.established, false);
  assert.deepEqual(detector.observe([note('a'), note('b')]), [], 'initial load never reports existing unread');
  assert.equal(detector.established, true);
  assert.deepEqual(detector.observe([note('a'), note('b')]), [], 'refresh does not replay');
  assert.deepEqual(detector.observe([note('b'), note('a')]), [], 'reconnect reordering does not replay');
  assert.deepEqual(detector.observe([note('c'), note('a'), note('b')]).map((item) => item.id), ['c']);
  assert.deepEqual(detector.observe([note('c'), note('a')]), [], 'a record seen once is never new again');
  assert.deepEqual(detector.observe([note('d', { readAt: '2026-11-30T10:00:00Z' }), note('c')]), [], 'already-read records are not announced');
  assert.deepEqual(detector.observe([note('b')]), [], 'records that left the page and returned are not new');
  detector.reset();
  assert.deepEqual(detector.observe([note('z'), note('y')]), [], 'identity reset re-establishes a baseline');
  assert.deepEqual(detector.observe(null), []);
});

test('toast content uses backend wording, prefers HIGH priority, and summarizes the rest', () => {
  assert.equal(liveToastContent([]), null);
  const content = liveToastContent([
    note('n1', { title: 'Alert assigned', message: 'Alert A-1 was assigned to you.' }),
    note('n2', { title: 'High-risk alert created', message: 'A high-risk transaction requires priority review.', priority: 'HIGH', type: 'HIGH_RISK_ALERT' }),
  ]);
  assert.equal(content.notification.id, 'n2');
  assert.equal(content.title, 'High-risk alert created');
  assert.equal(content.message, 'A high-risk transaction requires priority review.');
  assert.equal(content.additional, 1);
  assert.doesNotMatch(JSON.stringify(content), /fraud/i);
});

test('priority presentation uses risk language and always carries text, not color alone', () => {
  assert.deepEqual(notificationPresentation(note('h', { type: 'HIGH_RISK_ALERT', priority: 'HIGH' })), { tone: 'high', label: 'High risk', category: 'Alert', icon: 'alert' });
  assert.deepEqual(notificationPresentation(note('m', { type: 'MEDIUM_RISK_ALERT' })), { tone: 'medium', label: 'Medium risk', category: 'Alert', icon: 'alert' });
  assert.equal(notificationPresentation(note('e', { type: 'CASE_ESCALATED', priority: 'HIGH' })).label, 'High priority');
  const assigned = notificationPresentation(note('a', { type: 'ALERT_ASSIGNED' }));
  assert.equal(assigned.tone, 'info'); assert.equal(assigned.label, null); assert.equal(assigned.category, 'Assignment');
  assert.equal(notificationPresentation(note('s')).tone, 'neutral', 'informational notices are neutral, not red');
  assert.equal(notificationPresentation(undefined).tone, 'neutral');
});

test('resource navigation is built only for known types, encoded IDs and permitted routes', () => {
  assert.equal(notificationRoute(note('a', { resourceType: 'ALERT', resourceId: 'alert-1' })), '/alerts?alert=alert-1');
  assert.equal(notificationRoute(note('c', { resourceType: 'CASE', resourceId: 'c 1' })), '/cases/c%201');
  assert.equal(notificationRoute(note('t', { resourceType: 'TRANSACTION', resourceId: '../x?y' })), '/transactions/..%2Fx%3Fy');
  assert.equal(notificationRoute(note('v', { resourceType: 'VENDOR', resourceId: 'V-9' })), '/vendors/V-9');
  for (const resourceType of ['ACCOUNT', 'ACCESS_REQUEST', 'ACCOUNT_UNLOCK_REQUEST', 'UNKNOWN', 'constructor', '__proto__', 'toString', null]) {
    assert.equal(notificationRoute(note('u', { resourceType, resourceId: 'x' })), null, String(resourceType));
  }
  assert.equal(notificationRoute(note('m', { resourceType: 'CASE', resourceId: '  ' })), null);
  assert.equal(notificationRoute(note('m', { resourceType: 'CASE', resourceId: null })), null);
  const seen = [];
  assert.equal(notificationRoute(note('p', { resourceType: 'CASE', resourceId: 'c-1' }), { canAccessPath: (path) => { seen.push(path); return false; } }), null);
  assert.deepEqual(seen, ['/cases/c-1']);
});

test('invalidation coalescer runs immediately, collapses a burst into one trailing run, and cancels cleanly', () => {
  const timers = [];
  const schedule = (callback) => { timers.push(callback); return timers.length; };
  let runs = 0;
  const coalescer = createInvalidationCoalescer(() => { runs += 1; }, { schedule, cancelSchedule: () => {} });
  coalescer.trigger();
  assert.equal(runs, 1, 'no artificial delay for the first invalidation');
  for (let index = 0; index < 10; index += 1) coalescer.trigger();
  assert.equal(runs, 1);
  timers.shift()();
  assert.equal(runs, 2, 'exactly one trailing reconcile for the burst');
  timers.shift()();
  assert.equal(runs, 2, 'quiet window closes without extra work');
  coalescer.trigger();
  assert.equal(runs, 3);
  coalescer.trigger();
  coalescer.cancel();
  timers.splice(0).forEach((callback) => callback());
  coalescer.trigger();
  assert.equal(runs, 3, 'cancelled on unmount or identity change');
  const failing = createInvalidationCoalescer(() => { throw new Error('boom'); }, { schedule: () => 1, cancelSchedule: () => {} });
  assert.doesNotThrow(() => failing.trigger());
});

test('row arrival compares only settled snapshots of the same view', () => {
  let state = arrivedIds(null, { scopeKey: 'page-1', ids: ['a', 'b'] });
  assert.deepEqual(state.arrived, [], 'first snapshot is the baseline');
  state = arrivedIds(state.snapshot, { scopeKey: 'page-1', ids: ['c', 'a', 'b'] });
  assert.deepEqual(state.arrived, ['c']);
  state = arrivedIds(state.snapshot, { scopeKey: 'page-1', ids: ['a', 'b'] });
  assert.deepEqual(state.arrived, [], 'removals are not arrivals');
  state = arrivedIds(state.snapshot, { scopeKey: 'page-2', ids: ['x', 'y'] });
  assert.deepEqual(state.arrived, [], 'paging or filtering never highlights');
});

test('connection status is truthful: Live only when connected, nothing when unknown', () => {
  assert.equal(liveConnectionStatus('connected').label, 'Live');
  for (const state of ['connecting', 'reconnecting', 'disconnected', 'error']) assert.notEqual(liveConnectionStatus(state).label, 'Live', state);
  assert.match(liveConnectionStatus('reconnecting').label, /Reconnecting/);
  for (const state of ['idle', null, undefined, '__proto__', 'constructor']) assert.equal(liveConnectionStatus(state), null, String(state));
});

test('paged resource background refresh keeps rows for the same query only', async () => {
  let release;
  let page = [{ id: 'a' }];
  const resource = createPagedResource(async () => { if (release !== undefined) await new Promise((resolve) => { release = resolve; }); return { items: page, total: page.length }; });
  await resource.load();
  assert.deepEqual(resource.getSnapshot().items.map((item) => item.id), ['a']);
  release = null; page = [{ id: 'b' }, { id: 'a' }];
  const pending = resource.load(undefined, { background: true });
  assert.equal(resource.getSnapshot().status, 'loading');
  assert.equal(resource.getSnapshot().background, true);
  assert.deepEqual(resource.getSnapshot().items.map((item) => item.id), ['a'], 'rows remain visible while refreshing');
  release(); await pending;
  assert.deepEqual(resource.getSnapshot().items.map((item) => item.id), ['b', 'a']);
  assert.equal(resource.getSnapshot().background, false);
  release = undefined;
  const filtered = resource.load({ ...resource.getSnapshot().query, search: 'x' }, { background: true });
  assert.deepEqual(resource.getSnapshot().items, [], 'a different query never shows stale rows');
  await filtered;
  const plain = resource.load();
  assert.deepEqual(resource.getSnapshot().items, [], 'default loads are unchanged');
  await plain;
});

const renderWith = async (component, props, { app = {}, auth = { mode: 'AUTHENTICATED', effectiveRole: 'ADMIN', user: { id: 'u-1', role: 'ADMIN' } } } = {}) => {
  const { default: AppContext } = await vite.ssrLoadModule('/src/context/contextStore.js');
  const { default: AuthorizationContext } = await vite.ssrLoadModule('/src/auth/authorizationStore.js');
  return renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(AppContext.Provider, { value: { notifications: [], lastUpdated: null, unreadNotificationCount: 0, ...app } },
      createElement(AuthorizationContext.Provider, { value: auth }, createElement(component, props)))));
};
const visible = (html) => html.replace(/<span class="sr-only">[^<]*<\/span>/g, '').replace(/<[^>]+>/g, ' ');

test('Topbar bell renders the authoritative badge, its screen-reader equivalent and error marker', async () => {
  const { default: Topbar } = await vite.ssrLoadModule('/src/components/Topbar.jsx');
  const none = await renderWith(Topbar, {}, { app: { unreadNotificationCount: 0, notificationsLoaded: true } });
  assert.doesNotMatch(none, /notification-count/);
  assert.match(none, /aria-label="Open notifications"/);
  assert.match(none, /aria-describedby="notification-bell-description"/);
  assert.match(none, /id="notification-bell-description" class="sr-only">No unread notifications</);
  const some = await renderWith(Topbar, {}, { app: { unreadNotificationCount: 37, notificationsLoaded: true } });
  assert.match(some, /class="notification-count" aria-hidden="true">37</);
  assert.match(some, />37 unread notifications</);
  const many = await renderWith(Topbar, {}, { app: { unreadNotificationCount: 100, notificationsLoaded: true } });
  assert.match(many, /class="notification-count" aria-hidden="true">99\+</);
  assert.match(many, />100 unread notifications</);
  const failed = await renderWith(Topbar, {}, { app: { unreadNotificationCount: 0, notificationsLoaded: false, notificationsError: 'down' } });
  assert.match(failed, /notification-status-mark/);
  assert.match(failed, /Notifications couldn’t be loaded\./);
  assert.doesNotMatch(failed, /No unread notifications/, 'a failure is never presented as zero');
  assert.doesNotMatch(await renderWith(Topbar, {}, { app: { realtimeState: null } }), /live-status-label/);
  assert.match(await renderWith(Topbar, {}, { app: { realtimeState: 'connected' } }), /is-live-live[\s\S]*live-status-label">Live</);
  const reconnecting = await renderWith(Topbar, {}, { app: { realtimeState: 'reconnecting' } });
  assert.match(reconnecting, /live-status-label">Reconnecting…</);
  assert.doesNotMatch(reconnecting, /live-status-label">Live</);
});

test('notification center separates loading, error, unavailable, empty and refreshing states', async () => {
  const { default: NotificationCenter } = await vite.ssrLoadModule('/src/components/NotificationCenter.jsx');
  const base = { open: true, onClose: () => {}, onRetry: () => {} };
  assert.match(await renderWith(NotificationCenter, { ...base, loading: true, loaded: false }), /Loading notifications…/);
  const error = visible(await renderWith(NotificationCenter, { ...base, error: 'Notification storage is unavailable.', loaded: false }));
  assert.match(error, /Notifications couldn&#x27;t be loaded\.|Notifications couldn't be loaded\./);
  assert.match(error, /Retry/);
  assert.doesNotMatch(error, /all caught up/);
  assert.doesNotMatch(visible(await renderWith(NotificationCenter, { ...base, loaded: false })), /all caught up/);
  assert.match(visible(await renderWith(NotificationCenter, { ...base, loaded: true })), /all caught up/);
  const items = [note('n1', { type: 'HIGH_RISK_ALERT', priority: 'HIGH', title: 'High-risk alert created', resourceType: 'ALERT', resourceId: 'alert-1' }),
    note('n2', { type: 'ACCOUNT_LOCKED', priority: 'HIGH', title: 'Account locked', resourceType: 'ACCOUNT', resourceId: 'user-1', readAt: '2026-11-30T10:00:00Z' })];
  const routeFor = (item) => notificationRoute(item);
  const refreshing = await renderWith(NotificationCenter, { ...base, notifications: items, loading: true, unreadCount: 1, routeFor });
  assert.match(refreshing, /aria-busy="true"/);
  assert.match(refreshing, /Updating…/);
  assert.doesNotMatch(refreshing, /role="status"[^>]*>[^<]*Updating/, 'background refreshes do not interrupt assistive technology');
  const stale = visible(await renderWith(NotificationCenter, { ...base, notifications: items, error: 'down', unreadCount: 1, routeFor }));
  assert.match(stale, /Showing the last loaded list/);
  assert.match(stale, /High-risk alert created/);
  const list = await renderWith(NotificationCenter, { ...base, notifications: items, unreadCount: 1, routeFor, onMarkRead: () => {}, onMarkAllRead: () => {} });
  assert.match(list, /1 unread notification/);
  assert.match(list, /<button type="button" class="notification-item-main">[\s\S]*High-risk alert created/);
  assert.match(list, /<div class="notification-item-main">[\s\S]*Account locked/, 'unknown resource types render without navigation');
  assert.doesNotMatch(list, /user-1|href=/);
  assert.match(list, /aria-label="Mark as read: High-risk alert created"/);
  assert.doesNotMatch(list, /Mark as read: Account locked/, 'read items offer no read action');
  assert.match(list, /High risk/);
  assert.match(list, /Unread\./);
  assert.match(list, />Mark all as read</);
});

test('live notification toast renders backend wording with dismiss and safe open actions', async () => {
  const { LiveNotificationToast } = await vite.ssrLoadModule('/src/components/Notification.jsx');
  const toast = { key: 'k', notification: note('n1', { type: 'HIGH_RISK_ALERT', priority: 'HIGH', resourceType: 'ALERT', resourceId: 'a-1' }), title: 'High-risk alert created', message: 'A high-risk transaction requires priority review.', additional: 2 };
  const html = await renderWith(LiveNotificationToast, { toast, onDismiss: () => {} });
  assert.match(html, /New · High risk/);
  assert.match(html, /High-risk alert created/);
  assert.match(html, /\+2 more new notifications/);
  assert.match(html, /aria-label="Dismiss notification"/);
  assert.match(html, />View alert</);
  assert.match(html, /role="status" aria-live="polite" aria-atomic="true"/);
  const unknown = await renderWith(LiveNotificationToast, { toast: { ...toast, notification: note('n2', { resourceType: 'ACCOUNT', resourceId: 'u-1' }), additional: 0 }, onDismiss: () => {} });
  assert.doesNotMatch(unknown, /View alert|>Open</, 'no navigation for unmapped resources');
  const forbidden = await renderWith(LiveNotificationToast, { toast, onDismiss: () => {} }, { auth: { mode: 'AUTHENTICATED', effectiveRole: 'AUDITOR', user: { id: 'u', role: 'AUDITOR' }, can: () => false } });
  assert.doesNotMatch(forbidden, /View alert/, 'routes the role cannot open are not offered');
});

test('Alerts table marks authoritative arrivals, the focused alert and the viewer assignment', async () => {
  const { default: AlertsTable } = await vite.ssrLoadModule('/src/components/AlertsTable.jsx');
  const rows = [
    { id: 'new', transactionId: 'tx-1', title: 'Approval limit exceeded', severity: 'High', status: 'Active', timestamp: '2026-11-30T09:00:00Z', assignment: { assigneeId: 'me', assigneeName: 'Local auditor' } },
    { id: 'old', transactionId: 'tx-2', title: 'Duplicate payment', severity: 'Medium', status: 'Reviewed', timestamp: '2026-11-29T09:00:00Z', assignment: null },
  ];
  const html = await renderWith(AlertsTable, { alerts: rows, alertOwnerId: 'me', arrivedIds: new Set(['new']), focusedId: 'old' });
  assert.match(html, /<tr class="clickable row-arrived"[\s\S]*?alert-new-label">New</);
  assert.match(html, /<tr class="clickable row-focused"/);
  assert.match(html, /Local auditor<span class="badge badge-info alert-assignee-you">You</);
  assert.equal((html.match(/row-arrived/g) ?? []).length, 1);
  const plain = await renderWith(AlertsTable, { alerts: rows, alertOwnerId: 'someone-else' });
  assert.doesNotMatch(plain, /row-arrived|row-focused|alert-new-label|>You</);
});

test('one websocket subscription and no notification fabricated from transactions or socket payloads', async () => {
  const read = (file) => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const [alerts, context, dialog, center] = await Promise.all(['pages/Alerts.jsx', 'context/AppContext.jsx', 'components/LiveTransactionDialog.jsx', 'components/NotificationCenter.jsx'].map(read));
  assert.doesNotMatch(alerts, /realtimeService/, 'the Alerts page reuses the shared reconcile instead of a second subscription');
  assert.equal((context.match(/realtimeService\.onMessage/g) ?? []).length, 1);
  assert.match(context, /onMessage\(\(event\) => \{\s*if \(\['alerts\.changed', 'alerts\.catch_up', 'transactions\.changed'\]\.includes\(event\?\.type\)\) live\.trigger\(\);/);
  assert.match(context, /createInvalidationCoalescer\([\s\S]*?\{ windowMs: 2000 \}\)/, 'seed bursts collapse into one reconcile per window');
  assert.doesNotMatch(context, /setNotifications\(\s*\[?\s*event|setLiveNotification\(\s*\{[^}]*event/);
  assert.doesNotMatch(dialog, /setLiveNotification|showNotification|risk_level\s*===\s*'(HIGH|MEDIUM)'/);
  assert.doesNotMatch(`${center}${context}`, /localStorage|sessionStorage|document\.cookie/, 'read state is never persisted client-side');
  assert.doesNotMatch(center, /[Ff]raud/);
});
