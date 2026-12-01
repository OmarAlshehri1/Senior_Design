import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from '../../src/App.jsx';
import { saveAuthSession } from '../../src/auth/authSession.js';
import { apiClient, realtimeService } from './notificationsApi.js';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';

// Local-only Dashboard fixture. Numbers are deliberately not the production dataset size.
const params = new URLSearchParams(location.search);
const role = params.get('role') || 'ADMIN';
const iso = (offset) => new Date(Date.UTC(2026, 10, 30) - offset * 86400000).toISOString().slice(0, 10);
const RULES = [['segregation_of_duties', 'Segregation of Duties'], ['approval_limits', 'Approval Limits'], ['duplicate_payment', 'Duplicate Payments'], ['invoice_splitting', 'Invoice Splitting'], ['ghost_vendors', 'Ghost Vendors']];
const f = window.fixture = {
  calls: [], holds: [], hold: new Set(), fail: new Set(params.get('fail')?.split(',').filter(Boolean) ?? []), empty: params.get('empty') === '1',
  total: 12480, saved: [], quiet: params.get('quiet') === '1',
};
f.release = () => f.holds.splice(0).forEach((resolve) => resolve());
f.emit = () => realtimeService.emit({ type: 'alerts.changed' });
f.setRealtime = (state) => realtimeService.setState(state);
const wait = () => new Promise((resolve) => f.holds.push(resolve));

// Observations exist only on some days: a run, a two-day gap, then a run, plus one isolated day.
const observed = (offset) => (offset <= 11 && offset !== 5 && offset !== 6) || offset === 24 || (offset >= 40 && offset <= 44);
function analytics(period) {
  const days = Number(period.split('_')[0]);
  const risk = [], rules = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const has = !f.empty && !f.quiet && observed(offset);
    const date = iso(offset);
    risk.push({ date, average_risk_score: has ? Math.round((30 + ((offset * 7) % 23) + (offset === 24 ? 18 : 0)) * 100) / 100 : null,
      high_risk_transactions: has ? 3 + (offset % 4) : 0, medium_risk_transactions: has ? 9 + (offset % 5) : 0, low_risk_transactions: has ? 60 + offset : 0,
      alerts_created: has ? 1 + (offset % 3) : 0, confirmed_issues: has && offset % 4 === 0 ? 1 : 0, false_positives: has && offset % 5 === 0 ? 1 : 0 });
    RULES.forEach(([key, name], index) => rules.push({ date, rule_key: key, rule_name: name, violations: has ? [2, 7, 4, 1, 3][index] + (offset % 2) : 0 }));
  }
  return { period_days: days, period_start: iso(days - 1), period_end: iso(-1),
    coverage: f.empty ? { total_transactions: 0, fully_evaluated: 0, partially_evaluated: 0, not_evaluated: 0, coverage_percent: 0, by_rule: [], exclusions: [] }
      : { total_transactions: f.total, fully_evaluated: f.quiet ? f.total : f.total - 1310, partially_evaluated: f.quiet ? 0 : 1076, not_evaluated: f.quiet ? 0 : 234, coverage_percent: 98.13, by_rule: [],
        exclusions: f.quiet ? [] : [{ rule_key: 'approval_limits', reason: 'MISSING_REQUIRED_FIELDS', transaction_count: 1180 }, { rule_key: 'ghost_vendors', reason: 'RULE_CONTEXT_UNAVAILABLE', transaction_count: 310 }] },
    risk_trends: risk, rule_violation_trends: rules };
}
const categories = () => (f.quiet ? { items: [{category:null,transactions:f.total,high_risk_transactions:532}],total_transactions:f.total,scope:'ORGANIZATION' } : f.empty ? { items: [], total_transactions: 0, scope: 'ORGANIZATION' } : role === 'AUDITOR'
  ? { items: [{ category: 'Office Supplies', transactions: 2, high_risk_transactions: 1 }, { category: null, transactions: 1, high_risk_transactions: 0 }], total_transactions: 3, scope: 'ASSIGNED' }
  : { items: [['Office Supplies', 4200, 120], ['Inventory', 3600, 210], ['Utilities', 1800, 40], ['Logistics', 1200, 90], ['Marketing', 800, 30], ['Maintenance', 500, 12], [null, f.total - 12100, 30]]
    .map(([category, transactions, high]) => ({ category, transactions, high_risk_transactions: high })), total_transactions: f.total, scope: 'ORGANIZATION' });
const tx = (index) => ({ id: `INV-2026-${String(4810 - index).padStart(5, '0')}`, vendor_name: ['Northwind Office Supply', 'Gulf Logistics Co.', 'Al Noor Utilities', 'Riyadh Maintenance', 'Desert Marketing', 'Prime Inventory'][index],
  amount: [12450, 3890.5, 760, 18200, 2300, 940.25][index], currency: 'SAR', category: ['Office Supplies', 'Logistics', 'Utilities', 'Maintenance', 'Marketing', 'Inventory'][index],
  timestamp: `2026-11-30T0${index}:15:00Z`, risk_score: [82, 61, 22, 91, 35, 48][index], risk_level: ['HIGH', 'MEDIUM', 'LOW', 'HIGH', 'LOW', 'LOW'][index] });
const alerts = [
  { id: 'AL-77120', transaction_id: 'INV-2026-04813', severity: 'HIGH', title: 'Approval limit exceeded', risk_score: 91, status: 'ACTIVE', created_at: '2026-11-30T09:40:00Z', rule_keys: ['approval_limits'] },
  { id: 'AL-77118', transaction_id: 'INV-2026-04810', severity: 'HIGH', title: 'Possible duplicate payment', risk_score: 82, status: 'ACTIVE', created_at: '2026-11-30T08:05:00Z', rule_keys: ['duplicate_payment'] },
  { id: 'AL-77101', transaction_id: 'INV-2026-04809', severity: 'MEDIUM', title: 'Invoice splitting pattern', risk_score: 61, status: 'ACTIVE', created_at: '2026-11-29T16:30:00Z', rule_keys: ['invoice_splitting'] },
];

apiClient.get = async (path, options) => {
  const call = { method: 'GET', path, query: options?.query };
  f.calls.push(call);
  const key = path === '/analytics' ? `analytics:${options?.query?.period}` : path;
  if (f.hold.has(key) || f.hold.has(path)) await wait();
  if (f.fail.has(key) || f.fail.has(path)) throw Object.assign(new Error('Service unavailable.'), { status: 503 });
  if (path === '/auth/me') return { id: role.toLowerCase(), role, name: `Local ${role}` };
  if (path.endsWith('/capabilities')) return { enabled: false };
  if (path === '/notifications') return { items: [], unread_count: 0 };
  if (path === '/dashboard/summary') {
    if (f.empty) return { total_transactions: 0, transactions_evaluated: 0, high_risk_transactions: 0, medium_risk_transactions: 0, low_risk_transactions: 0, average_risk_score: 0, active_alerts: 0, generated_at: '2026-11-30T09:45:00Z' };
    if (role === 'AUDITOR') return { total_transactions: 3, transactions_evaluated: 3, high_risk_transactions: 1, medium_risk_transactions: 1, low_risk_transactions: 1, average_risk_score: 58.2, active_alerts: 2, generated_at: '2026-11-30T09:45:00Z' };
    const extra = f.total - 12480;
    return { total_transactions: f.total, transactions_evaluated: f.total - 70, high_risk_transactions: 532, medium_risk_transactions: 1874, low_risk_transactions: 10004 + extra, average_risk_score: 31.47,
      active_alerts: 46, generated_at: '2026-11-30T09:45:00Z', dataset: { id: 1, label: 'Payments', currency: 'SAR', source_schema: 'payments' } };
  }
  if (path === '/dashboard/categories') return categories();
  if (path === '/system/dataset') return { enabled: true, currency: 'USD', model_version: 'payments-primary-no-calendar-1.0.0', model_status: 'READY' };
  if (path === '/dashboard/amount-bands') {
    if (role === 'AUDITOR') throw Object.assign(new Error('Forbidden'), { status: 403 });
    const rows = f.empty ? [[0, 1000, 0, 0, 0], [1000, null, 0, 0, 0]] : [[0, 1000, 4100, 30, 0], [1000, 5000, 3600, 60, 2], [5000, 10000, 1900, 110, 30], [10000, 50000, 1700, 540, 160], [50000, 100000, 520, 330, 140], [100000, null, 190, 804, 200]];
    return { currency: 'USD', excluded_other_currency: f.empty ? 0 : 2, bands: rows.map(([lower, upper, low, medium, high]) => ({ lower, upper, transactions: low + medium + high, total_amount: (lower + (upper ?? lower * 2)) / 2 * (low + medium + high), low, medium, high, unscored: 0 })) };
  }
  if (path === '/analytics') {
    if (role === 'AUDITOR') throw Object.assign(new Error('Forbidden'), { status: 403 });
    return analytics(options?.query?.period ?? '30_DAYS');
  }
  if (path === '/alerts/filter-options') return f.empty ? { supported: true, rules: true, types: [], counts: { total: 0, active: 0, reviewed: 0, active_high: 0, active_medium: 0 } }
    : role === 'AUDITOR' ? { supported: true, rules: true, types: [], counts: { total: 2, active: 2, reviewed: 0, active_high: 1, active_medium: 1 } }
      : { supported: true, rules: true, types: [], counts: { total: 166, active: 46, reviewed: 120, active_high: 18, active_medium: 28 } };
  if (path === '/alerts') { const items = f.empty ? [] : role === 'AUDITOR' ? alerts.slice(0, 2) : alerts; return { items, total: items.length, page: 1, page_size: 10 }; }
  if (path === '/transactions/filter-options') return { categories: [], risk_levels: ['low', 'medium', 'high'], rule_statuses: [], sorts: ['newest'] };
  if (path === '/transactions') {
    const base = f.empty ? [] : role === 'AUDITOR' ? [0, 1, 3].map(tx) : [0, 1, 2, 3, 4, 5].map(tx);
    const rows = [...f.saved, ...base].filter((row) => !options?.query?.category || row.category === options.query.category).slice(0, options?.query?.page_size ?? 10);
    return { items: rows, total: rows.length, page: 1, page_size: options?.query?.page_size ?? 10 };
  }
  throw new Error(`Unexpected local GET: ${path}`);
};
apiClient.post = async (path, body) => {
  f.calls.push({ method: 'POST', path, body });
  if (path !== '/transactions') throw new Error(`Unexpected local POST: ${path}`);
  f.total += 1;
  const result = { ...body, vendor_name: body.vendor_name ?? 'Local supplier', amount: body.amount ?? 250, currency: 'SAR', category: 'Office Supplies', timestamp: '2026-11-30T10:00:00Z', data_quality_status: 'COMPLETE', missing_fields: [], rule_status: 'PASSED', rule_score: 5, ai_score: 12, risk_score: 8, risk_level: 'LOW', rule_results: [] };
  f.saved.unshift(result);
  return result;
};
window.fetch = () => Promise.reject(new Error('Network disabled in local browser fixture'));
saveAuthSession({ access_token: `local-${role}`, refresh_token: 'local-refresh', user: { id: role.toLowerCase(), role, name: `Local ${role}` } });
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
