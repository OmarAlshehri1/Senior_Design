// Local-only browser fixture. No API, authentication, or production data is accessed.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import AuthorizationContext from '../../src/auth/authorizationStore.js';
import { apiClient } from './companyImportApi.js';
import CompanyImports from '../../src/pages/CompanyImports.jsx';
import WorkspaceProvider, { useWorkspace } from '../../src/workspace/WorkspaceProvider.jsx';
import FeedReview from '../../src/pages/FeedReview.jsx';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';

const columns = ['Reference', 'Date', 'Amount', 'Currency', 'Vendor'];
const sample = [{ row: 2, record: { Reference: 'LOCAL-1', Date: '2026-11-30T10:00:00Z', Amount: '123.40', Currency: 'SAR', Vendor: 'Local supplier' } }];
const row = { id: 'local-row', record_id: 'LOCAL-1', source_id: 'company-b', vendor_name: 'Local supplier', amount: '123.40', currency: 'SAR',
  source_date: '2026-11-30', received_at: '2026-11-30T10:00:00Z', evaluated_at: '2026-11-30T10:01:00Z',
  processing_status: 'COMPLETED', coverage: { evaluated: 3, total: 5 }, rule_score: 50, ai_score: null, risk_score: null, risk_level: null,
  unscored_reason: 'MODEL_UNAVAILABLE', rules: [{ rule_key: 'DUPLICATE_PAYMENTS', status: 'FAILED', detail: 'Matching invoice found.', gate_reasons: [] }],
  review: { status: 'OPEN', team_id: null, version: 0 }, evidence: [], events: [], event_count: 0 };
window.fixture = { calls: [], columns: null, mode: 'ready', rejected: false, pending: 9, failProgress: false, failList: false, failSummary: false, delay: 0 };
const f = window.fixture;
apiClient.get = async (path, options) => {
  f.calls.push({ method: 'GET', path, query: options?.query });
  if (f.delay) await new Promise((resolve) => setTimeout(resolve, f.delay));
  if (path.endsWith('/capabilities')) return { enabled: path !== '/payments-model-review/capabilities', max_rows: 50000, max_bytes: 26214400 };
  if (path.endsWith('/sources')) return { items: [{ id: 'company-a', active: true }, { id: 'company-b', active: true }] };
  if (path === '/company-imports/history') return { profiles: [], items: f.saved ? [{id:'local-batch',filename:'existing.xlsx',inserted:20,duplicates:3,confirmed_at:'2026-12-04T16:00:00Z'}] : [] };
  if (path.endsWith('/progress')) {
    if (f.progressStatus) throw Object.assign(new Error('Session expired'), {status:f.progressStatus});
    if (f.failProgress) throw new Error('Progress temporarily offline');
    return { id: 'local-batch', confirmed: true, total: 23, inserted: 20, duplicates: 3, completed: 23 - f.pending, pending: f.pending, blocked: 0, rejected: 0 };
  }
  if (path === '/feed-review/transactions') {
    if (f.failList) throw new Error('Feed temporarily offline');
    return { items: f.mode === 'empty' ? [] : [row, { ...row, id: 'high', record_id: 'LOCAL-HIGH', risk_score: 90, risk_level: 'HIGH', ai_score: 75 }, { ...row, id: 'medium', record_id: 'LOCAL-MEDIUM', risk_score: 60, risk_level: 'MEDIUM', ai_score: 50 }], total: f.mode === 'empty' ? 0 : 3 };
  }
  if (path.startsWith('/feed-review/transactions/')) return row;
  if (path === '/feed-review/exception-teams') return { items: [{ id: 'local-team', name: 'Local audit team' }] };
  if (path === '/feed-review/exceptions') return { items: [row], total: 1 };
  if (path.startsWith('/feed-review/exceptions/')) return row;
  if (path === '/feed-review/summary') {
    if (f.failSummary) throw new Error('Summary temporarily offline');
    return { source_id: 'company-b', scope: 'SOURCE', as_of: '2026-11-30T10:01:00Z',
      counts: { transactions: 23, completed: 23, pending: 0, combined_risk_scored: 0, combined_risk_unscored: 23, open_exceptions: 1 },
      currencies: [{ currency: 'SAR', transactions: 12, amounts_recorded: 12, recorded_amount: '100.00' }, { currency: 'USD', transactions: 11, amounts_recorded: 11, recorded_amount: '75.00' }],
      departments: [], departments_group_count: 0, rules: [], schedule: [], schedule_limit: 100, schedule_truncated: true };
  }
  throw new Error(`Unexpected fixture GET ${path}`);
};
apiClient.postRaw = async (path, file, options) => {
  f.calls.push({ method: 'UPLOAD', path, query: options.query });
  if (f.delay) await new Promise((resolve) => setTimeout(resolve, f.delay));
  const cols = f.columns ?? columns;
  return { id: 'local-batch', filename: file.name, total: 23, columns: cols, sheets: [], sheet: null, sample: f.columns ? [{ row: 2, record: Object.fromEntries(cols.map((c) => [c, 'x'])) }] : sample };
};
apiClient.post = async (path, body) => {
  f.calls.push({ method: 'POST', path, body });
  if (f.delay) await new Promise((resolve) => setTimeout(resolve, f.delay));
  if (path.endsWith('/preview')) return { revision: 'a'.repeat(64), counts: { ACCEPTED: 14, PARTIAL: 9, REJECTED: f.rejected ? 1 : 0 },
    existing_duplicates: 3, conflicts: 0, examples: [{ row: 2, record_id: 'LOCAL-1', canonical: { amount: '123.40', currency: 'SAR' }, intake_status: 'PARTIAL', field_eligibility: [], reasons: [{ field: 'vendor_id', code: 'VENDOR_IDENTITY_UNAVAILABLE' }] }],
    issues: f.rejected ? [{ row: 15, reasons: [{ field: 'amount', code: 'INVALID_AMOUNT' }] }] : [] };
  if (path.endsWith('/confirm')) return { inserted: 20, duplicates: 3 };
  if (path.endsWith('/actions')) return { version: 1 };
  throw new Error(`Unexpected fixture POST ${path}`);
};
apiClient.getFile = async (path, options) => { f.calls.push({ method: 'DOWNLOAD', path, query: options.query }); return new Blob(['local export']); };
// Any accidental real API request fails closed in this fixture.
window.fetch = () => Promise.reject(new Error('Network requests are disabled in the local fixture'));
// Stand-in for the Dashboard route: shows which data source is active.
function ActiveSource() {
  const { workspace } = useWorkspace();
  return <main><h1>Dashboard</h1><p data-active-source>{workspace.kind}:{workspace.sourceId ?? ''}</p></main>;
}
createRoot(document.getElementById('root')).render(
  <AuthorizationContext.Provider value={{ effectiveRole: 'ADMIN', user: { id: 'local-admin' } }}>
    <WorkspaceProvider client={apiClient}>
      <BrowserRouter><Routes><Route path="/feed-review" element={<FeedReview />} /><Route path="/" element={<ActiveSource />} /><Route path="*" element={<CompanyImports />} /></Routes></BrowserRouter>
    </WorkspaceProvider>
  </AuthorizationContext.Provider>,
);
