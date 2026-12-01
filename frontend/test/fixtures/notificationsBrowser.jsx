import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from '../../src/App.jsx';
import { saveAuthSession, clearAuthSession } from '../../src/auth/authSession.js';
import { apiClient, realtimeService } from './notificationsApi.js';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';

const note = (id, fields) => ({ id, type: 'SYSTEM_NOTICE', priority: 'NORMAL', title: id, message: null, timestamp: '2026-11-30T09:00:00Z', readAt: null, resourceType: null, resourceId: null, ...fields });
const alert = (id, fields = {}) => ({ id, transaction_id: `tx-${id}`, severity: 'HIGH', title: 'Approval limit exceeded', risk_score: 82, status: 'ACTIVE', created_at: '2026-11-30T09:00:00Z', rule_keys: ['approval_limits'], assignment: null, ...fields });

const f = window.fixture = {
  identity: { id: 'admin', role: 'ADMIN', name: 'Local administrator' },
  calls: [], holds: [], holdNotifications: false, holdAlerts: false,
  failNotifications: false, failRead: false, failReadAll: false, unreadCount: null,
  notifications: {
    admin: [
      note('n-high', { type: 'HIGH_RISK_ALERT', priority: 'HIGH', title: 'High-risk alert created', message: 'A high-risk transaction requires priority review.', resourceType: 'ALERT', resourceId: 'alert-1', timestamp: '2026-11-30T08:00:00Z' }),
      note('n-account', { type: 'ACCOUNT_LOCKED', priority: 'HIGH', title: 'Account locked', message: 'An account was locked after repeated unsuccessful sign-in attempts. This message is intentionally long so wrapping can be checked on narrow screens without clipping.', resourceType: 'ACCOUNT', resourceId: 'user-9', timestamp: '2026-11-30T07:00:00Z' }),
      note('n-read', { type: 'CASE_ASSIGNED', title: 'Case assigned', message: 'A case was assigned to you.', resourceType: 'CASE', resourceId: 'case-1', readAt: '2026-11-30T07:30:00Z', timestamp: '2026-11-30T06:00:00Z' }),
    ],
    'auditor-a': [
      note('n-auditor', { type: 'ALERT_ASSIGNED', title: 'Alert assigned', message: 'Alert alert-9 was assigned to you.', resourceType: 'TRANSACTION', resourceId: 'tx-secret' }),
    ],
  },
  alerts: [alert('alert-1'), alert('alert-2', { severity: 'MEDIUM', risk_score: 55, title: 'Duplicate payment', rule_keys: ['duplicate_payment'], created_at: '2026-11-30T08:30:00Z' })],
  saved: [],
};
f.change = (role, id = role) => { f.identity = { id, role, name: `Local ${role}` }; saveAuthSession({ access_token: `local-${id}`, refresh_token: `local-r-${id}`, user: f.identity }); };
f.logout = () => clearAuthSession();
f.emit = (event = { type: 'alerts.changed' }) => realtimeService.emit(event);
f.setRealtime = (next) => realtimeService.setState(next);
f.listenerCount = () => realtimeService.listenerCount;
f.add = (owner, fields) => { f.notifications[owner].unshift(note(fields.id, { timestamp: new Date().toISOString(), ...fields })); };
f.addAlert = (id, fields = {}) => { f.alerts.unshift(alert(id, { created_at: new Date().toISOString(), ...fields })); };
f.release = () => f.holds.splice(0).forEach((resolve) => resolve());
const wait = () => new Promise((resolve) => f.holds.push(resolve));

apiClient.get = async (path, options) => {
  const who = { ...f.identity };
  f.calls.push({ method: 'GET', path, who: who.id, query: options?.query });
  if (path === '/auth/me') return who;
  if (path.endsWith('/capabilities')) return { enabled: false };
  if (path === '/notifications') {
    if (f.holdNotifications) await wait();
    if (f.failNotifications) throw Object.assign(new Error('Notification storage is unavailable.'), { status: 503 });
    const items = (f.notifications[who.id] ?? []).map((item) => ({ ...item }));
    return { items, total: items.length, unread_count: f.unreadCount ?? items.filter((item) => item.readAt === null).length, page: 1, page_size: 100 };
  }
  if (path === '/alerts/filter-options') return { supported: true, rules: false, types: [], counts: { active: f.alerts.length, active_high: f.alerts.filter((a) => a.severity === 'HIGH').length, active_medium: f.alerts.filter((a) => a.severity === 'MEDIUM').length, reviewed: 0 } };
  if (path === '/alerts') {
    if (f.holdAlerts) await wait();
    const search = options?.query?.search;
    const items = search ? f.alerts.filter((a) => a.id.includes(search) || a.transaction_id.includes(search)) : f.alerts;
    return { items, total: items.length, page: 1, page_size: options?.query?.page_size ?? 10 };
  }
  if (path === '/transactions/filter-options') return { categories: [], risk_levels: ['low', 'medium', 'high'], rule_statuses: [], sorts: ['newest'] };
  if (path === '/transactions') return { items: f.saved, total: f.saved.length, page: 1, page_size: options?.query?.page_size ?? 10 };
  if (path.startsWith('/transactions/')) throw Object.assign(new Error('Transaction not found.'), { status: 404 });
  if (path === '/dashboard/amount-bands') return { currency: 'USD', excluded_other_currency: 0, bands: [{ lower: 0, upper: 1000, transactions: 30, total_amount: 12000, low: 28, medium: 2, high: 0, unscored: 0 }, { lower: 1000, upper: null, transactions: 12, total_amount: 90000, low: 6, medium: 4, high: 2, unscored: 0 }] };
  if (path === '/dashboard/summary') return { total_transactions: f.saved.length, transactions_evaluated: f.saved.length, low_risk_transactions: f.saved.length, medium_risk_transactions: 0, high_risk_transactions: 0, active_alerts: f.alerts.length };
  if (path === '/dashboard/categories') return { total_transactions: f.saved.length, items: [] };
  if (path.startsWith('/reviews/') || path === '/cases') return { items: [], total: 0 };
  if (path === '/system/dataset') return { enabled: false };
  throw new Error(`Unexpected local GET: ${path}`);
};
apiClient.patch = async (path) => {
  f.calls.push({ method: 'PATCH', path, who: f.identity.id });
  if (f.failRead) throw Object.assign(new Error('Notification storage is unavailable.'), { status: 503 });
  const id = decodeURIComponent(path.split('/')[2]);
  const item = f.notifications[f.identity.id]?.find((entry) => entry.id === id);
  if (!item) throw Object.assign(new Error('Not found'), { status: 404 });
  item.readAt = item.readAt ?? '2026-11-30T10:00:00Z';
  return { id, readAt: item.readAt };
};
apiClient.post = async (path, body) => {
  f.calls.push({ method: 'POST', path, body, who: f.identity.id });
  if (path === '/notifications/read-all') {
    if (f.failReadAll) throw Object.assign(new Error('Notification storage is unavailable.'), { status: 503 });
    (f.notifications[f.identity.id] ?? []).forEach((item) => { item.readAt = item.readAt ?? '2026-11-30T10:00:00Z'; });
    return { updated: 1 };
  }
  if (path === '/transactions') {
    // A LOW server result: the backend creates no alert and no notification.
    const result = { ...body, vendor_name: body.vendor_name ?? 'Local supplier', amount: body.amount ?? 10, currency: 'SAR', timestamp: '2026-11-30T10:00:00Z', data_quality_status: 'COMPLETE', missing_fields: [], rule_status: 'PASSED', rule_score: 5, ai_score: 12, risk_score: 8, risk_level: 'LOW', rule_results: [] };
    f.saved.unshift(result);
    return result;
  }
  throw new Error(`Unexpected local POST: ${path}`);
};
window.fetch = () => Promise.reject(new Error('Network disabled in local browser fixture'));

if (new URLSearchParams(location.search).get('as') !== 'none') f.change(f.identity.role, f.identity.id);
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
