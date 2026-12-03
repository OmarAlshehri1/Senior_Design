import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from '../../src/App.jsx';
import { saveAuthSession } from '../../src/auth/authSession.js';
import { apiClient } from './notificationsApi.js';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';

// Local-only report fixture. No production report is generated or downloaded.
const params = new URLSearchParams(location.search);
const role = params.get('role') || 'ADMIN';
const f = window.fixture = { calls: [], holds: [], hold: new Set(), fail: new Set(params.get('fail')?.split(',').filter(Boolean) ?? []), downloads: [], created: 0, empty: params.get('empty') === '1' };
f.release = () => f.holds.splice(0).forEach((resolve) => resolve());
const wait = () => new Promise((resolve) => f.holds.push(resolve));
// Capture saved files instead of downloading them.
const originalClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function click() { if (this.download) { f.downloads.push(this.download); return; } return originalClick.call(this); };

const scope = role === 'SUPERVISOR' ? 'TEAM' : 'ORGANIZATION';
const reportDocument = (day) => ({
  schema_version: '2.0.0', approval_status: 'DRAFT', generation_status: 'COMPLETED', title: 'Daily Business Report', organization_name: 'Al Noor Retail',
  recipient: 'Management and Audit Supervisor', sender: 'Continuous Auditing System — automated preparation', data_context: 'DEMONSTRATION', scope,
  team_name: scope === 'TEAM' ? 'Riyadh audit team' : null, period_start: `${day}T00:00:00Z`, period_end: `${day}T00:00:00Z`, as_of: '2026-11-30T09:00:00Z',
  metrics: { total_transactions: 214, evaluated_transactions: 198, coverage_percent: '92.52', scored_transactions: 205, average_risk_score: '34.71',
    risk_distribution: { LOW: 168, MEDIUM: 25, HIGH: 12 }, unscored_transactions: 9, unique_exception_transactions: 31, rule_failure_occurrences: 38,
    amount_totals: [{ currency: 'SAR', amount: '481250.50', transactions: 201 }, { currency: 'USD', amount: '12400.00', transactions: 9 }],
    high_risk_amount_totals: [{ currency: 'SAR', amount: '96400.00', transactions: 12 }], missing_amount_or_currency: 4 },
  rules: [['segregation_of_duties', 'Segregation of Duties', 190, 4], ['approval_limits', 'Approval Limits', 176, 17], ['duplicate_payment', 'Duplicate Payments', 198, 9], ['invoice_splitting', 'Invoice Splitting', 150, 2], ['ghost_vendors', 'Ghost Vendors', 120, 6]]
    .map(([key, name, evaluated, failed]) => ({ key, name, evaluated, not_evaluated: 214 - evaluated, failed, transaction_ids: [], exclusions: {} })),
  findings: [
    { id: 'F1', title: 'Risk priorities', text: '12 of 214 transactions are classified HIGH; 25 are MEDIUM and 168 LOW.', transaction_ids: [], analysis: { recommended_review: 'Start with the linked higher-risk transactions and inspect their failed-rule evidence.' }, analysis_source: 'BASELINE' },
    { id: 'F2', title: 'Approval Limits', text: '17 transactions have a stored FAILED result for Approval Limits, out of 176 evaluated for this rule.', transaction_ids: [], analysis: { recommended_review: 'Compare each flagged amount with the approver authority effective at the transaction date.' }, analysis_source: 'BASELINE' },
  ],
  recommendations: [{ finding_id: 'F1', priority: 'HIGH', proposed_owner: 'Audit Supervisor / assigned Auditor', action: 'Review high-risk records and supporting documents; document each investigation outcome.' }],
  conclusion: 'The 31 transactions with rule exceptions and 12 high-risk classifications identify review priorities.',
  limitations: ['User-declared demonstration data; findings are for workflow validation, not real business conclusions.'],
  methodology: 'Risk = 0.60 × rule score + 0.40 × anomaly score.', terms: 'This draft helps management prioritize investigation and control review.',
  narrative: { status: 'DISABLED' },
});
const business = f.empty ? [] : [
  { id: '6f1c2b0a-0000-4000-8000-000000000001', scope, team_id: null, period_start: '2026-11-29T00:00:00Z', period_end: '2026-11-30T00:00:00Z', created_at: '2026-11-30T08:10:00Z', title: 'Daily Business Report', organization_name: 'Al Noor Retail', data_context: 'DEMONSTRATION' },
  { id: '6f1c2b0a-0000-4000-8000-000000000002', scope, team_id: null, period_start: '2026-11-28T00:00:00Z', period_end: '2026-11-29T00:00:00Z', created_at: '2026-11-29T08:10:00Z', title: 'Daily Business Report', organization_name: 'Al Noor Retail', data_context: 'DEMONSTRATION' },
];
const daily = (id, day, status = 'COMPLETED') => ({ id, type: 'DAILY', status, period_start: `${day}T00:00:00Z`, period_end: `${day}T23:59:59Z`, created_at: `${day}T23:00:00Z`, completed_at: status === 'COMPLETED' ? `${day}T23:05:00Z` : null,
  summary: { report_version: '1.2', daily_summary: { total_transactions: 214, transactions_evaluated: 198, high_risk_transactions: 12, average_risk_score: 34.7, active_alerts: 9, reviewed_alerts: 14 },
    risk_distribution: { low: 168, medium: 25, high: 12 }, alert_summary: { total: 23, active: 9, reviewed: 14, high: 12, medium: 11 },
    rule_summary: [{ rule_key: 'approval_limits', rule_name: 'Approval Limits', violation_count: 17 }, { rule_key: 'duplicate_payment', rule_name: 'Duplicate Payments', violation_count: 9 }],
    high_risk_transactions: [{ id: 'INV-2026-04813', vendor_name: 'Riyadh Maintenance', amount: 18200, currency: 'SAR', risk_score: 91, risk_level: 'HIGH' }] } });
const dailies = f.empty ? [] : [daily('DR-2026-11-29', '2026-11-29'), daily('DR-2026-11-28', '2026-11-28')];
const feed = { source_id: 'company-riyadh', team_id: null, as_of: '2026-11-30T09:00:00Z', scope: role === 'ADMIN' ? 'SOURCE' : 'SUPERVISOR_REVIEW_QUEUE', period_start: null, period_end: null,
  counts: { transactions: 9478, completed: 9300, pending: 120, blocked: 40, other_unprocessed: 18, failed_transactions: 610, open_exceptions: 420, in_review: 90, closed_exceptions: 100, combined_risk_scored: 9100, combined_risk_unscored: 200 },
  currencies: [{ currency: 'SAR', transactions: 9200, amounts_recorded: 9150, recorded_amount: '21480390.25', failed_recorded_amount: '1840200.00' }, { currency: 'USD', transactions: 278, amounts_recorded: 270, recorded_amount: '145200.00', failed_recorded_amount: null }],
  departments: Array.from({ length: 100 }, (_, index) => ({ category: index ? `Department ${index}` : null, currency: 'SAR', transactions: 200 - index, completed: 190 - index, failed_transactions: 10, recorded_amount: String(10000 + index) })),
  departments_limit: 100, departments_group_count: 132, departments_truncated: true,
  rules: ['approval_limits', 'duplicate_payment', 'ghost_vendors', 'invoice_splitting', 'segregation_of_duties'].map((rule_key, index) => ({ rule_key, passed: 8000 + index, failed: 100 + index, not_evaluated: 50, missing_or_unknown: 0 })),
  schedule: Array.from({ length: 100 }, (_, index) => ({ id: `s-${index}` })), schedule_limit: 100, schedule_truncated: true };

apiClient.get = async (path, options) => {
  f.calls.push({ method: 'GET', path, query: options?.query });
  if (f.hold.has(path)) await wait();
  if (f.fail.has(path)) throw Object.assign(new Error('Report storage is unavailable.'), { status: 503 });
  if (path === '/auth/me') return { id: role.toLowerCase(), role, name: `Local ${role}` };
  if (path.endsWith('/capabilities')) return path === '/feed-review/capabilities' ? { enabled: true } : { enabled: false };
  if (path === '/notifications') return { items: [], unread_count: 0 };
  if (path === '/alerts') return { items: [], total: 0 };
  if (path === '/transactions') return { items: [], total: 0, page: 1, page_size: 10 };
  if (path === '/transactions/filter-options') return { categories: [], risk_levels: [], rule_statuses: [], sorts: ['newest'] };
  if (path === '/reports/business') return { items: business, total: business.length, page: 1, page_size: 10 };
  if (path.startsWith('/reports/business/')) { const id = path.split('/').pop(); const row = business.find((item) => item.id === id); return { ...row, document: { ...reportDocument(row.period_start.slice(0, 10)), period_start: row.period_start, period_end: row.period_end, ...(row.fixtureEmpty ? { metrics: { ...reportDocument('2026-11-01').metrics, total_transactions: 0, evaluated_transactions: 0, risk_distribution: {LOW:0,MEDIUM:0,HIGH:0} } } : {}), ...(row.fixtureLarge ? {metrics: {...reportDocument('2026-11-01').metrics,total_transactions:30000}} : {}) } }; }
  if (path === '/reports') { if (role !== 'ADMIN') throw Object.assign(new Error('Forbidden'), { status: 403 }); return { items: dailies, total: dailies.length, page: 1, page_size: 10 }; }
  if (path === '/reports/schedule') return { enabled: true };
  if (path === '/feed-review/sources') return { items: [{ id: 'company-riyadh', active: true }] };
  if (path === '/feed-review/transactions') return { items: [], total: 0, page: 1, page_size: 25 };
  if (path === '/feed-review/exception-teams') return { items: [{ id: 'team-1', name: 'Riyadh audit team' }] };
  if (path === '/feed-review/summary') return { ...feed, team_id: options?.query?.team_id ?? null, period_start: options?.query?.period_start ?? null, period_end: options?.query?.period_end ?? null };
  if (path === '/payments-model-review/capabilities') return { enabled: false };
  throw new Error(`Unexpected local GET: ${path}`);
};
apiClient.getFile = async (path, options) => {
  const format = options?.query?.format ?? 'xlsx';
  f.calls.push({ method: 'FILE', path, query: options?.query });
  if (f.hold.has(`file:${format}`)) await wait();
  if (f.fail.has(`file:${format}`)) throw Object.assign(new Error('Export service unavailable.'), { status: 503 });
  return new Blob([format === 'html' ? '<!doctype html><title>Memo</title><h1>Daily Business Report</h1>' : `${format} bytes`]);
};
apiClient.post = async (path, body) => {
  f.calls.push({ method: 'POST', path, body });
  if (f.hold.has(`post:${path}`)) await wait();
  if (f.fail.has(`post:${path}`)) throw Object.assign(new Error('Report storage is not configured.'), { status: 503 });
  if (path === '/reports/business') { f.created += 1; const row={...business[0],id:`6f1c2b0a-0000-4000-8000-${String(100+f.created).padStart(12,'0')}`,period_start:body.period_start,period_end:body.period_end,fixtureEmpty:new Date(new Date(body.period_start).getTime()+3*3600000).toISOString().startsWith('2026-01'),fixtureLarge:new Date(body.period_end)-new Date(body.period_start)>=28*86400000};business.unshift(row);return row; }
  if (path === '/reports/latest' || path === '/reports') return dailies[0];
  throw new Error(`Unexpected local POST: ${path}`);
};
window.fetch = () => Promise.reject(new Error('Network disabled in local browser fixture'));
saveAuthSession({ access_token: `local-${role}`, refresh_token: 'local-refresh', user: { id: role.toLowerCase(), role, name: `Local ${role}` } });
createRoot(document.getElementById('root')).render(<BrowserRouter><App /></BrowserRouter>);
