import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import AuthorizationContext from '../../src/auth/authorizationStore.js';
import { AppProvider } from '../../src/context/AppContext.jsx';
import Dashboard from '../../src/pages/Dashboard.jsx';
import Topbar from '../../src/components/Topbar.jsx';
import { apiClient, realtimeService } from './liveTransactionApi.js';
import { workProgressFor } from './workProgressData.js';
import { saveAuthSession } from '../../src/auth/authSession.js';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';

const role = new URLSearchParams(location.search).get('role') || 'ADMIN';
saveAuthSession({ access_token: 'local-only', refresh_token: 'local-only', user: { id: 'local-user' } });
const f = window.fixture = { calls: [], saved: [], status: 201, hold: false, publish: false, unscored: false, emit: (event) => realtimeService.emit(event) };
const alert = { id: 'authoritative-alert', transaction_id: 'server-id', severity: 'HIGH', title: 'Authoritative review alert', risk_score: 87, status: 'ACTIVE', created_at: '2026-11-30T10:00:00Z' };
apiClient.get = async (path, options) => {
  f.calls.push({ method: 'GET', path, query: options?.query });
  if (path === '/vendors') return { items: [{ id: 'V-ENTERED', name: 'Entered supplier', monitoringStatus: 'NORMAL' }], total: 1 };
  if (path.startsWith('/vendors/')) return { vendor: {id: 'V-ENTERED', name: 'Entered supplier', monitoringStatus: 'NORMAL'}, transactions: [{amount: 100, currency: 'USD'}, {amount: 300, currency: 'USD'}] };
  if (path === '/transactions/filter-options') return { categories: [], risk_levels: ['low', 'medium', 'high'], rule_statuses: ['passed', 'review'], sorts: ['newest'] };
  if (path === '/transactions') return { items: f.saved, total: f.saved.length, page: 1, page_size: options?.query?.page_size || 10 };
  if (path === '/dashboard/work-progress') return workProgressFor(role);
  if (path === '/dashboard/summary') return { total_transactions: f.saved.length, transactions_evaluated: f.saved.length, low_risk_transactions: 0, medium_risk_transactions: 0, high_risk_transactions: f.saved.length, active_alerts: f.publish ? 1 : 0 };
  if (path === '/dashboard/categories') return { total_transactions: f.saved.length, items: f.saved.length ? [{ category: 'Server category', transactions: f.saved.length, high_risk_transactions: f.saved.length }] : [] };
  if (path === '/alerts') return { items: f.publish ? [alert] : [], total: f.publish ? 1 : 0 };
  if (path === '/notifications') return { items: f.publish ? [{ id: 'authoritative-notification', type: 'HIGH_RISK_ALERT', priority: 'HIGH', title: 'Authoritative notification', resourceType: 'ALERT', resourceId: alert.id, readAt: null, createdAt: '2026-11-30T10:00:00Z' }] : [], unread_count: f.publish ? 1 : 0 };
  throw new Error(`Unexpected local GET: ${path}`);
};
apiClient.post = async (path, body) => {
  f.calls.push({ method: 'POST', path, body });
  if (path !== '/transactions') throw new Error(`Unexpected local POST: ${path}`);
  if (f.hold) await new Promise((resolve) => { f.release = resolve; });
  if (f.status !== 201) throw Object.assign(new Error('Local request failed'), { status: f.status });
  const result = { ...body, id: body.id, vendor_name: 'Authoritative vendor', category: 'Server category', amount: 321.5, currency: 'USD', timestamp: '2026-11-30T10:00:00Z', vendor_monitoring_status: null, data_quality_status: 'PARTIAL', missing_fields: ['vendor_id'], rule_status: 'REVIEW', rule_score: 80, ai_score: f.unscored ? null : 97.5, risk_score: f.unscored ? null : 87, risk_level: f.unscored ? null : 'HIGH', unscored_reason: f.unscored ? 'MODEL_UNAVAILABLE' : null,
    rule_results: ['segregation_of_duties', 'approval_limits', 'duplicate_payment', 'invoice_splitting', 'ghost_vendors'].map((key, i) => ({ rule_key: key, status: i === 0 ? 'PASSED' : i === 4 ? 'NOT_EVALUATED' : 'FAILED', detail: `Recorded outcome for ${key}` })) };
  f.saved.unshift(result);
  return result;
};
// The real API client and socket are replaced above. Block accidental API network access.
window.fetch = () => Promise.reject(new Error('Network disabled in local browser fixture'));
createRoot(document.getElementById('root')).render(<BrowserRouter><AuthorizationContext.Provider value={{ effectiveRole: role, user: { name: 'Local reviewer', role } }}><AppProvider><Topbar onMenuToggle={() => {}} /><main><Dashboard /></main></AppProvider></AuthorizationContext.Provider></BrowserRouter>);
