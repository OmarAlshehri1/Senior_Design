import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from '../../src/App.jsx';
import { saveAuthSession } from '../../src/auth/authSession.js';
import { apiClient, realtimeService } from './notificationsApi.js';
import { workProgressFor } from './workProgressData.js';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';

// Local-only Phase 9 fixture: no production API, no real data. The mock keeps
// just enough state to drive the UI; real authorization is tested in SQL.
const SOURCE = 'acme-upload-2026';
const people = { admin: ['ADMIN', 'Local Admin'], sup: ['SUPERVISOR', 'Sara Supervisor'], ali: ['AUDITOR', 'Ali Auditor'], bea: ['AUDITOR', 'Bea Auditor'] };
const vendors = Array.from({ length: 30 }, (_, i) => ({ id: String(101 + i), vendor_id: `V-${String.fromCharCode(65 + (i % 26))}${i >= 26 ? i : ''}`, name: i < 26 ? `Vendor ${String.fromCharCode(65 + i)}` : `Vendor Extra ${i}` }));
const categories = ['Office Supplies', 'Travel', 'Equipment', 'Services'];
const transactions = Array.from({ length: 12 }, (_, i) => ({
  id: `TX-${String(i + 1).padStart(4, '0')}`, vendor_id: vendors[i % 4].vendor_id, vendor_name: vendors[i % 4].name, category: categories[i % 4],
  amount: 100 * (i + 1), currency: 'SAR', timestamp: `2026-11-${String(28 - i).padStart(2, '0')}T10:00:00Z`, transaction_timestamp: `2026-11-${String(28 - i).padStart(2, '0')}T10:00:00Z`,
  risk_score: [82, 55, 20, 30][i % 4], risk_level: ['HIGH', 'MEDIUM', 'LOW', 'LOW'][i % 4], rule_score: 40, ai_score: 30,
}));
const note = (id, fields) => ({ id, type: 'SYSTEM_NOTICE', priority: 'NORMAL', title: id, message: null, timestamp: new Date().toISOString(), readAt: null, resourceType: null, resourceId: null, ...fields });
const f = window.fixture = {
  calls: [], who: 'admin', notifications: { admin: [], sup: [], ali: [], bea: [] }, scope: [], alertGrants: { ali: ['TX-0012'] }, nextId: 1,
  alerts: [{ id: 'AL-900', transaction_id: 'TX-0001', severity: 'HIGH', title: 'Approval limit exceeded', risk_score: 91, status: 'ACTIVE', created_at: '2026-11-30T09:40:00Z', rule_keys: ['approval_limits'], assignment: null }],
};
f.change = (id) => { f.who = id; saveAuthSession({ access_token: `local-${id}`, refresh_token: `r-${id}`, user: { id, role: people[id][0], name: people[id][1] } }); };
f.emit = () => realtimeService.emit({ type: 'alerts.changed' });
f.add = (owner, fields) => f.notifications[owner].unshift(note(fields.id, fields));
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const vendorById = (id) => vendors.find((v) => v.id === id);

// Fixture model of the database union (alert grants + direct + vendor + category).
function auditorRows(id) {
  const active = f.scope.filter((s) => s.auditor_id === id && !s.revoked);
  return transactions.filter((t) => (f.alertGrants[id] ?? []).includes(t.id)
    || active.some((s) => (s.scope_type === 'TRANSACTION' && s.target === t.id) || (s.scope_type === 'VENDOR' && vendorById(s.target)?.vendor_id === t.vendor_id)
      || (s.scope_type === 'CATEGORY' && s.target === t.category)));
}
const scopeJson = (s) => ({ id: s.id, auditor_id: s.auditor_id, scope_type: s.scope_type, assigned_by_name: people[s.by][1], created_at: '2026-11-30T10:00:00Z',
  target: s.scope_type === 'VENDOR' ? { id: s.target, label: vendorById(s.target).name, vendor_id: vendorById(s.target).vendor_id, dataset_active: true }
    : s.scope_type === 'CATEGORY' ? { id: s.target, label: s.target, dataset_active: true }
      : (() => { const t = transactions.find((x) => x.id === s.target); return { id: t.id, label: t.id, vendor_name: t.vendor_name, amount: t.amount, currency: 'SAR', category: t.category, dataset_active: true }; })() });
const summary = { source_id: SOURCE, as_of: '2026-11-30T10:00:00Z', scope: 'SOURCE', period_start: null, period_end: null,
  counts: { transactions: 1240, completed: 1180, pending: 40, blocked: 12, other_unprocessed: 8, failed_transactions: 214, open_exceptions: 96, in_review: 31, closed_exceptions: 87, combined_risk_scored: 1012, combined_risk_unscored: 168 },
  rules: [['segregation_of_duties', 1100, 60, 20], ['approval_limits', 1080, 92, 8], ['duplicate_payment', 1150, 18, 12], ['invoice_splitting', 990, 41, 149], ['ghost_vendors', 1120, 33, 27]].map(([rule_key, passed, failed, not_evaluated]) => ({ rule_key, passed, failed, not_evaluated, missing_or_unknown: 0 })),
  currencies: [{ currency: 'SAR', transactions: 1100, amounts_recorded: 1100, recorded_amount: '2450180.25', failed_recorded_amount: '402100.00' }, { currency: 'USD', transactions: 140, amounts_recorded: 140, recorded_amount: '88120.40', failed_recorded_amount: null }],
  departments: [['Operations', 'SAR', 420, 70], ['IT', 'SAR', 300, 52], ['Marketing', 'SAR', 210, 40], ['IT', 'USD', 140, 20], ['Facilities', 'SAR', 170, 32]].map(([category, currency, n, failed]) => ({ category, currency, transactions: n, completed: n - 5, failed_transactions: failed, amounts_recorded: n, recorded_amount: '1000.00', failed_recorded_amount: '10.00' })),
  departments_limit: 100, departments_group_count: 5, departments_truncated: false, clocks: [], schedule: [], schedule_limit: 100, schedule_truncated: true };
const feedRow = (i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, record_id: `ACME-${1000 + i}`, source_id: SOURCE, vendor_name: ['Northwind', 'Gulf Logistics', 'Al Noor'][i % 3], category: ['Operations', 'IT', 'Marketing'][i % 3], amount: 500 * (i + 1), currency: 'SAR', source_date: `2026-10-${10 + i}`, received_at: '2026-11-30T08:00:00Z', processing_status: 'COMPLETED', rule_score: [80, 20, 40][i % 3], ai_score: [70, 15, null][i % 3], risk_score: [76, 18, null][i % 3], risk_level: ['HIGH', 'LOW', null][i % 3], coverage: { evaluated: [5, 5, 4][i % 3], total: 5 } });

apiClient.get = async (path, options = {}) => {
  const q = options.query ?? {};
  f.calls.push({ method: 'GET', path, query: q, who: f.who });
  const role = people[f.who][0];
  if (path === '/auth/me') return { id: f.who, role, name: people[f.who][1] };
  if (path === '/feed-review/capabilities') return { enabled: true };
  if (path.endsWith('/capabilities')) return { enabled: false };
  if (path === '/notifications') { const items = f.notifications[f.who].map((n) => ({ ...n })); return { items, total: items.length, unread_count: items.filter((n) => n.readAt === null).length, page: 1, page_size: 100 }; }
  if (path === '/system/dataset') return { model_version: '1.0.0', model_status: 'READY', ai_score_interpretation: 'Retail percentile rank' };
  if (path === '/settings') return { organization_name: 'Retail Store Operations' };
  if (path === '/dashboard/work-progress') return workProgressFor(role);
  if (path === '/dashboard/summary') return role === 'AUDITOR' ? { total_transactions: auditorRows(f.who).length, transactions_evaluated: auditorRows(f.who).length, high_risk_transactions: 1, medium_risk_transactions: 0, low_risk_transactions: 0, average_risk_score: 40, active_alerts: 1 }
    : { total_transactions: 47532, transactions_evaluated: 47531, high_risk_transactions: 532, medium_risk_transactions: 1874, low_risk_transactions: 45125, average_risk_score: 31.47, active_alerts: 46, generated_at: '2026-11-30T09:45:00Z', dataset: { id: 1, label: 'Payments', currency: 'SAR' } };
  if (path === '/dashboard/categories') return { items: categories.map((category) => ({ category, transactions: 10, high_risk_transactions: 1 })), total_transactions: 40, scope: role === 'AUDITOR' ? 'ASSIGNED' : 'ORGANIZATION' };
  if (path === '/analytics') return role === 'AUDITOR' ? fail(403, 'Forbidden') : { period_days: 30, period_start: '2026-11-01', period_end: '2026-12-01', coverage: { total_transactions: 47532, fully_evaluated: 47531, partially_evaluated: 0, not_evaluated: 1, coverage_percent: 100, by_rule: [], exclusions: [] }, risk_trends: [], rule_violation_trends: [] };
  if (path === '/alerts/filter-options') return { supported: true, rules: false, types: [], counts: { total: 1, active: 1, reviewed: 0, active_high: 1, active_medium: 0 } };
  if (path === '/alerts') return { items: f.alerts, total: f.alerts.length, page: 1, page_size: q.page_size ?? 10 };
  if (path === '/transactions/filter-options') return { categories, risk_levels: ['low', 'medium', 'high'], rule_statuses: [], sorts: ['newest'] };
  if (path === '/transactions') { const rows = role === 'AUDITOR' ? auditorRows(f.who) : transactions; return { items: rows.slice(0, q.page_size ?? 10), total: rows.length, page: 1, page_size: q.page_size ?? 10 }; }
  if (path === '/feed-review/sources') return { items: [{ id: SOURCE, active: true }] };
  if (path === '/feed-review/vendors') return role === 'AUDITOR' ? fail(403, 'FORBIDDEN') : (f.uploadedVendors ?? { transactions: 1240, vendor_count: 1, vendors_truncated: false, case_data_available: false,
    vendors: [{ vendor_id: 'V-NW', vendor_name: 'Northwind', currency: 'SAR', transactions: 1240, total_amount: '620000.00', average_amount: '500.00', min_amount: '500.00', max_amount: '1500.00',
      scored: 2, high: 1, medium: 0, low: 1, unscored: 1, average_risk_score: '47.00', flagged: 127, open_exceptions: 127, in_review: 0, closed_exceptions: 0, flagged_amount: '63500.00' }] });
  if (path === '/feed-review/summary') return role === 'AUDITOR' ? fail(403, 'FORBIDDEN') : (f.uploadedSummary ?? summary);
  if (path.startsWith('/feed-review/transactions/')) return { ...feedRow(0), invoice_number: 'ACME-INV-1000', coverage: { evaluated: 5, total: 5 } };
  if (path === '/feed-review/transactions') return { items: [0, 1, 2].map(feedRow), total: f.uploadedTotal ?? 1240, page: 1, page_size: 25 };
  if (path === '/feed-review/exceptions') return { items: [0].map((i) => ({ ...feedRow(i), review: { status: 'OPEN', version: 0 }, rules: [] })), total: 127, page: 1, page_size: 25 };
  if (path === '/feed-review/exception-teams') return { items: [] };
  if (path === '/teams') return [{ id: 'team-1', name: 'Team One', supervisor_id: 'sup' }];
  if (path === '/teams/activity') return { overview: { team_members: 2, active_assignments: 1, open_alerts: 1 }, activity: [],
    workload: ['ali', 'bea'].map((id) => ({ user_id: id, name: people[id][1], role: 'AUDITOR', team_id: 'team-1', assigned_alerts: 1, open_reviews: 1, completed_today: 0 })) };
  if (path.startsWith('/teams/')) return [];
  if (path === '/users') return { items: [], total: 0, page: 1, page_size: 100 };
  if (/^\/users\/[^/]+\/login-history$/.test(path)) return { items: [], total: 0, page: 1, page_size: 20 };
  if (path.startsWith('/vendors/V-00')) return {vendor:{id:path.split('/').at(-1),name:'Preset supplier',monitoringStatus:'NORMAL'},transactions:[]};
  if (path === '/vendors/filter-options') return { search: false, statuses: ['NORMAL', 'WATCHLISTED', 'BLOCKED'] };
  if (path === '/vendors') return { items: vendors.slice(0, 5).map((v) => ({ id: v.vendor_id, vendorId: v.vendor_id, name: v.name, monitoringStatus: 'NORMAL', riskLevel: 'LOW', transactionCount: 3, totalTransactionValue: 900, activeAlerts: 0, openCases: 0, ruleViolations: 0 })), total: 5, page: 1, page_size: 25 };
  if (path.startsWith('/audit-scope/auditors/')) {
    const id = decodeURIComponent(path.split('/').pop());
    if (role === 'AUDITOR' && id !== f.who) fail(403, 'FORBIDDEN');
    return { auditor: { id, name: people[id][1] }, can_manage: role !== 'AUDITOR', items: f.scope.filter((s) => s.auditor_id === id && !s.revoked).map(scopeJson) };
  }
  if (path === '/audit-scope/targets') {
    const term = (q.search ?? '').toLowerCase();
    const pick = (items) => ({ items: items.slice(0, q.limit ?? 20), truncated: items.length > (q.limit ?? 20) });
    if (q.scope_type === 'VENDOR') return pick(vendors.filter((v) => !term || v.name.toLowerCase().includes(term) || v.vendor_id.toLowerCase().includes(term)).map((v) => ({ target: v.id, label: v.name, vendor_id: v.vendor_id, monitoring_status: 'NORMAL' })));
    if (q.scope_type === 'CATEGORY') return pick(categories.filter((c) => !term || c.toLowerCase().includes(term)).map((c) => ({ target: c, label: c, transactions: 3 })));
    return pick(transactions.filter((t) => !term || t.id.toLowerCase().includes(term) || t.vendor_name.toLowerCase().includes(term)).map((t) => ({ target: t.id, label: t.id, vendor_name: t.vendor_name, amount: t.amount, currency: 'SAR', category: t.category })));
  }
  f.calls.push({ method: 'UNEXPECTED', path });
  return { items: [], total: 0, page: 1, page_size: 25 };
};
apiClient.getFile = async (path, options = {}) => { f.calls.push({ method: 'FILE', path, query: options.query, who: f.who }); return new Blob(['local'], { type: 'application/octet-stream' }); };
apiClient.patch = async (path) => {
  f.calls.push({ method: 'PATCH', path, who: f.who });
  const id = decodeURIComponent(path.split('/')[2]);
  const item = f.notifications[f.who].find((n) => n.id === id);
  if (item) item.readAt = '2026-11-30T10:00:00Z';
  return { id, readAt: '2026-11-30T10:00:00Z' };
};
apiClient.delete = async (path) => {
  f.calls.push({ method: 'DELETE', path, who: f.who });
  const item = f.scope.find((s) => s.id === decodeURIComponent(path.split('/').pop()));
  if (!item || item.revoked) fail(404, 'NOT_FOUND');
  item.revoked = true;
  return { id: item.id, revoked_at: '2026-11-30T10:05:00Z' };
};
apiClient.post = async (path, body) => {
  f.calls.push({ method: 'POST', path, body, who: f.who });
  if (path.startsWith('/audit-scope/auditors/')) {
    const auditor = decodeURIComponent(path.split('/').pop());
    if (f.scope.some((s) => !s.revoked && s.auditor_id === auditor && s.scope_type === body.scope_type && s.target === body.target)) fail(409, 'CONFLICT');
    const item = { id: `scope-${f.nextId++}`, auditor_id: auditor, scope_type: body.scope_type, target: body.target, by: f.who };
    f.scope.push(item);
    return scopeJson(item);
  }
  if (path === '/transactions') {
    return { ...body, data_quality_status: 'COMPLETE', missing_fields: [], rule_status: 'REVIEW', rule_score: 40, ai_score: 63.2, risk_score: 49.3, risk_level: 'LOW',
      rule_results: ['segregation_of_duties', 'approval_limits', 'duplicate_payment', 'invoice_splitting', 'ghost_vendors'].map((rule_key) => ({ rule_key, status: 'PASSED', detail: 'Recorded server outcome' })) };
  }
  throw new Error(`Unexpected local POST: ${path}`);
};
window.fetch = () => Promise.reject(new Error('Network disabled in local browser fixture'));
f.change(new URLSearchParams(location.search).get('as') || 'admin');
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
