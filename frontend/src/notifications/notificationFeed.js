// Presentation and live-update helpers for authoritative notification records.
// Nothing here creates a notification: every record comes from the REST API.
import { isNotificationUnread, NOTIFICATION_TYPES } from './notifications.js';

export const MAX_BADGE_COUNT = 99;

// Backend `unread_count` → badge text. Zero, negative or invalid counts show no badge.
export function formatUnreadBadge(count) {
  if (!Number.isFinite(count) || count < 1) return null;
  const whole = Math.trunc(count);
  return whole > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(whole);
}

export function describeUnread(count) {
  if (!Number.isFinite(count) || count < 1) return 'No unread notifications';
  const whole = Math.trunc(count);
  return `${whole.toLocaleString('en-US')} unread ${whole === 1 ? 'notification' : 'notifications'}`;
}

// The first successful response for an identity establishes the baseline and is
// never reported as new. Later responses report unread records whose IDs were
// not part of any earlier authoritative response.
export function createNewNotificationDetector() {
  let known = null;
  return Object.freeze({
    observe(items = []) {
      const list = Array.isArray(items) ? items.filter((item) => item?.id != null) : [];
      if (known === null) {
        known = new Set(list.map((item) => item.id));
        return [];
      }
      const fresh = list.filter((item) => !known.has(item.id) && isNotificationUnread(item));
      list.forEach((item) => known.add(item.id));
      return fresh;
    },
    reset() { known = null; },
    get established() { return known !== null; },
  });
}

const ALERT_RISK_TYPES = Object.freeze({
  [NOTIFICATION_TYPES.HIGH_RISK_ALERT]: { tone: 'high', label: 'High risk' },
  [NOTIFICATION_TYPES.MEDIUM_RISK_ALERT]: { tone: 'medium', label: 'Medium risk' },
});
const ASSIGNMENT_TYPES = new Set([
  NOTIFICATION_TYPES.ALERT_ASSIGNED, NOTIFICATION_TYPES.ALERT_REASSIGNED, NOTIFICATION_TYPES.CASE_ASSIGNED,
]);
const CASE_TYPES = new Set([
  NOTIFICATION_TYPES.CASE_ESCALATED, NOTIFICATION_TYPES.CASE_CLOSURE_REQUESTED, NOTIFICATION_TYPES.CASE_CLOSURE_APPROVED,
  NOTIFICATION_TYPES.CASE_CLOSURE_REJECTED, NOTIFICATION_TYPES.SLA_DUE_SOON, NOTIFICATION_TYPES.SLA_OVERDUE,
]);
const SECURITY_TYPES = new Set([
  NOTIFICATION_TYPES.ACCOUNT_LOCKED, NOTIFICATION_TYPES.ACCOUNT_UNLOCKED, NOTIFICATION_TYPES.ACCOUNT_UNLOCK_REQUESTED,
  NOTIFICATION_TYPES.ACCOUNT_UNLOCK_REJECTED, NOTIFICATION_TYPES.SECURITY_ALERT,
]);
const ACCESS_TYPES = new Set([NOTIFICATION_TYPES.ACCESS_REQUEST_SUBMITTED, NOTIFICATION_TYPES.ACCESS_REQUEST_APPROVED]);
const VENDOR_TYPES = new Set([
  NOTIFICATION_TYPES.VENDOR_WATCHLIST_REQUEST, NOTIFICATION_TYPES.VENDOR_WATCHLIST_APPROVED,
  NOTIFICATION_TYPES.VENDOR_BLOCK_REQUEST, NOTIFICATION_TYPES.VENDOR_BLOCKED,
]);

// Visual language follows the product risk palette. The label carries the
// meaning in text so priority never depends on color alone.
export function notificationPresentation(notification) {
  const type = notification?.type;
  const risk = ALERT_RISK_TYPES[type];
  const highPriority = notification?.priority === 'HIGH';
  const category = risk ? 'Alert'
    : ASSIGNMENT_TYPES.has(type) ? 'Assignment'
      : CASE_TYPES.has(type) ? 'Case'
        : SECURITY_TYPES.has(type) ? 'Security'
          : ACCESS_TYPES.has(type) ? 'Access'
            : VENDOR_TYPES.has(type) ? 'Vendor'
              : type === NOTIFICATION_TYPES.REVIEW_REQUIRED ? 'Review' : 'Update';
  const icon = risk ? 'alert'
    : ASSIGNMENT_TYPES.has(type) ? 'assignment'
      : CASE_TYPES.has(type) ? 'case'
        : SECURITY_TYPES.has(type) ? 'security'
          : VENDOR_TYPES.has(type) ? 'vendor' : 'info';
  if (risk) return { ...risk, category, icon };
  if (highPriority) return { tone: 'high', label: 'High priority', category, icon };
  return { tone: ASSIGNMENT_TYPES.has(type) ? 'info' : 'neutral', label: null, category, icon };
}

// Only resource types with a known, existing route are navigable. Unknown
// types, missing IDs or routes the current role cannot open produce null.
const RESOURCE_ROUTES = Object.freeze({
  ALERT: (id) => `/alerts?alert=${encodeURIComponent(id)}`,
  CASE: (id) => `/cases/${encodeURIComponent(id)}`,
  TRANSACTION: (id) => `/transactions/${encodeURIComponent(id)}`,
  VENDOR: (id) => `/vendors/${encodeURIComponent(id)}`,
});

export function notificationRoute(notification, { canAccessPath = () => true } = {}) {
  const build = Object.hasOwn(RESOURCE_ROUTES, notification?.resourceType ?? '')
    ? RESOURCE_ROUTES[notification.resourceType] : null;
  const id = typeof notification?.resourceId === 'string' ? notification.resourceId.trim()
    : Number.isFinite(notification?.resourceId) ? String(notification.resourceId) : '';
  if (!build || !id) return null;
  const path = build(id);
  return canAccessPath(path.split('?')[0]) ? path : null;
}

// One toast per authoritative refresh, using the backend's own wording.
export function liveToastContent(fresh = []) {
  if (!Array.isArray(fresh) || fresh.length === 0) return null;
  const primary = fresh.find((item) => item.priority === 'HIGH') ?? fresh[0];
  return {
    notification: primary,
    title: primary.title || 'New notification',
    message: primary.message || null,
    additional: fresh.length - 1,
  };
}

// Leading-edge coalescer: the first invalidation runs immediately (no
// artificial delay). Further invalidations inside the window collapse into a
// single trailing run, so a burst costs at most two authoritative refreshes.
export function createInvalidationCoalescer(run, {
  windowMs = 800,
  schedule = (callback, delay) => setTimeout(callback, delay),
  cancelSchedule = (timerId) => clearTimeout(timerId),
} = {}) {
  let timer = null;
  let pending = false;
  let cancelled = false;
  const execute = () => {
    try { run(); } catch { /* Each resource reports its own failure state. */ }
    timer = schedule(() => {
      timer = null;
      if (pending && !cancelled) { pending = false; execute(); }
    }, windowMs);
  };
  return Object.freeze({
    trigger() {
      if (cancelled) return;
      if (timer !== null) { pending = true; return; }
      execute();
    },
    cancel() {
      cancelled = true;
      pending = false;
      if (timer !== null) cancelSchedule(timer);
      timer = null;
    },
    get pending() { return pending; },
  });
}

// Prominent page-top warning for a confirmed MEDIUM/HIGH risk-alert
// notification. Input is only authoritative REST records that the new-item
// detector reported; nothing is derived from transaction risk values. Auditors
// receive the TRANSACTION form for alerts inside their assigned audit scope.
export const RISK_WARNING_SEVERITY = Object.freeze({
  [NOTIFICATION_TYPES.HIGH_RISK_ALERT]: 'HIGH',
  [NOTIFICATION_TYPES.MEDIUM_RISK_ALERT]: 'MEDIUM',
});

export function isRiskWarningNotification(item) {
  const id = typeof item?.resourceId === 'string' ? item.resourceId.trim() : '';
  return Object.hasOwn(RISK_WARNING_SEVERITY, item?.type ?? '') && ['ALERT', 'TRANSACTION'].includes(item.resourceType)
    && id !== '' && isNotificationUnread(item);
}

// HIGH outranks MEDIUM; otherwise the newest confirmed record leads. A visible
// HIGH warning is never replaced by a later MEDIUM one, only counted.
export function nextRiskWarning(current, fresh = []) {
  const risky = (Array.isArray(fresh) ? fresh : []).filter(isRiskWarningNotification);
  if (!risky.length) return current ?? null;
  const primary = risky.find((item) => item.type === NOTIFICATION_TYPES.HIGH_RISK_ALERT) ?? risky[0];
  const severity = RISK_WARNING_SEVERITY[primary.type];
  if (current?.severity === 'HIGH' && severity !== 'HIGH') return { ...current, additional: current.additional + risky.length };
  return {
    key: primary.id,
    notification: primary,
    severity,
    title: primary.title || (severity === 'HIGH' ? 'High-risk alert created' : 'Medium-risk alert created'),
    message: primary.message || null,
    additional: risky.length - 1 + (current ? 1 + current.additional : 0),
  };
}
