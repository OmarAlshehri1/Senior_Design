import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { canRunLiveTransaction, newLiveTransactionId, emptyLiveTransaction, LIVE_EXAMPLES, liveTransactionPayload, createLiveTransactionService, liveTransactionError } from '../src/services/liveTransaction.js';

let vite, Result, Dashboard, Authorization, AppContext;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  ({ LiveTransactionResult: Result } = await vite.ssrLoadModule('/src/components/LiveTransactionDialog.jsx'));
  ({ default: Dashboard } = await vite.ssrLoadModule('/src/pages/Dashboard.jsx'));
  ({ default: Authorization } = await vite.ssrLoadModule('/src/auth/authorizationStore.js'));
  ({ default: AppContext } = await vite.ssrLoadModule('/src/context/contextStore.js'));
});
after(async () => { await vite?.close(); });
const render = (component, props) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(component, props)));

test('only Admin and Supervisor have a live action; Auditor and unknown roles do not', () => {
  for (const role of ['ADMIN', 'SUPERVISOR', 'AUDITOR', 'UNKNOWN']) {
    const allowed = ['ADMIN', 'SUPERVISOR'].includes(role);
    assert.equal(canRunLiveTransaction(role), allowed);
    const html = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(Authorization.Provider, { value: { effectiveRole: role } },
        createElement(AppContext.Provider, { value: { transactions: [], alerts: [] } }, createElement(Dashboard)))));
    assert.equal(html.includes('Run live transaction'), allowed);
  }
});
test('generated IDs fit the backend contract and are unique; examples contain inputs only', () => {
  const ids = new Set(Array.from({ length: 1000 }, newLiveTransactionId));
  assert.equal(ids.size, 1000);
  for (const id of ids) assert.match(id, /^EXPO-\d{8}-[A-F0-9]{20}$/);
  for (const example of Object.values(LIVE_EXAMPLES)) assert.doesNotMatch(JSON.stringify(example), /risk|score|rule_results/i);
  assert.equal(emptyLiveTransaction().amount, '');
});
test('payload uses entered values and preserves missing data without supplying made-up context', () => {
  const form = { ...emptyLiveTransaction(), id: ' Custom-ID ', vendor_name: ' Recorded vendor ', amount: '42.125', currency: 'usd', category: 'Services', invoice_number: 'Invoice 7', created_by: 'A', approved_by: 'B', approver_role: 'Manager', approval_limit: '50', timestamp: '2026-11-30T10:00:00Z' };
  assert.deepEqual(liveTransactionPayload(form), { id: 'Custom-ID', vendor_name: 'Recorded vendor', vendor_id: null, amount: 42.125, currency: 'USD', category: 'Services', invoice_number: 'Invoice 7', created_by: 'A', approved_by: 'B', approver_role: 'Manager', approval_limit: 50, timestamp: '2026-11-30T10:00:00.000Z' });
  const partial = liveTransactionPayload(emptyLiveTransaction());
  assert.equal(partial.amount, null); assert.equal(partial.timestamp, null); assert.equal(partial.approved_by, null);
  assert.equal(liveTransactionPayload({ ...emptyLiveTransaction(), amount: '0' }).amount, 0);
  for (const changes of [{ amount: '-1' }, { amount: 'Infinity' }, { approval_limit: '-2' }, { id: '' }, { currency: 'invalid' }, { timestamp: 'invalid' }]) assert.throws(() => liveTransactionPayload({ ...emptyLiveTransaction(), ...changes }));
});
test('one POST preserves response evidence, uses measured request time, and never caps slow responses', async () => {
  const calls = [], readings = [100, 6500];
  const response = { id: 'returned', rule_score: 81, ai_score: 27, risk_score: 59.4, risk_level: 'MEDIUM', rule_results: [] };
  const service = createLiveTransactionService({ post: async (...args) => { calls.push(args); return response; } }, () => readings.shift());
  const payload = liveTransactionPayload({ ...emptyLiveTransaction(), id: 'entered' });
  const result = await service.process(payload);
  assert.deepEqual(calls, [['/transactions', payload]]);
  assert.equal(result.transaction, response);
  assert.equal(result.responseTimeMs, 6400);
  const html = render(Result, result);
  assert.match(html, /59\.4\/100/); assert.match(html, /MEDIUM/); assert.match(html, /6\.40 s/);
  assert.match(html, /Browser-measured request time/);
  assert.doesNotMatch(html, /backend compute time|S4|under 5|<5|alert latency/i);
});
test('failed POSTs are never retried or reported as success and errors have actionable messages', async () => {
  for (const status of [400, 422, 401, 403, 409, 503, undefined]) {
    const error = Object.assign(new Error('Server failure'), { status }); let count = 0;
    const service = createLiveTransactionService({ post: async () => { count++; throw error; } });
    await assert.rejects(service.process({ id: 'same-id' }), error); assert.equal(count, 1);
    assert.ok(liveTransactionError(error).length > 20);
  }
  assert.match(liveTransactionError({ status: 409 }), /new ID/);
  assert.match(liveTransactionError({ status: 503 }), /may have been saved/);
});
test('returned rule results and missing AI/risk render without fabrication or frontend classification', () => {
  const transaction = { id: 'server-reference', vendor_name: 'Server vendor', amount: 12, currency: 'EUR', rule_score: 0, ai_score: null, risk_score: null, risk_level: 'HIGH', data_quality_status: 'PARTIAL', unscored_reason: 'MODEL_UNAVAILABLE', rule_status: 'NOT_EVALUATED', missing_fields: ['approved_by'],
    rule_results: [{ rule_key: 'segregation_of_duties', status: 'PASSED', detail: 'Distinct actors' }, { rule_key: 'approval_limits', status: 'FAILED', detail: 'Limit exceeded' }, { rule_key: 'ghost_vendors', status: 'NOT_EVALUATED', evidence: { gate_reasons: ['REGISTRY_UNAVAILABLE'] } }] };
  const html = render(Result, { transaction, responseTimeMs: 2310 });
  for (const text of ['server-reference', 'Server vendor', 'EUR', 'AI score unavailable', 'Unscored', 'MODEL_UNAVAILABLE', 'PASSED', 'FAILED', 'NOT EVALUATED', 'Distinct actors', 'Limit exceeded', 'REGISTRY UNAVAILABLE']) assert.ok(html.includes(text), text);
  assert.match(html, /0\/100/); assert.doesNotMatch(html, /HIGH|badge-high/);
  assert.doesNotMatch(html, /Alert creation latency/);
  assert.match(render(Result, { transaction: { ...transaction, latency_ms: 123 }, responseTimeMs: 2310 }), /Alert creation latency<\/span><strong>123 ms/);
  assert.match(render(Result, { transaction, alertLatencyMs: 456, responseTimeMs: 2310 }), /Alert creation latency<\/span><strong>456 ms/);
});
test('Dashboard, recent rows, and shared context contain no old fake transaction or alert path', async () => {
  for (const file of ['pages/Dashboard.jsx', 'components/RecentTransactionsTable.jsx', 'context/AppContext.jsx']) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /TEMPORARY_TRANSACTIONS|temporaryTransactions|simulateNewTransaction|simulationScenarios|nextAlertNumber|setTimeout\([\s\S]*?, 900\)/);
  }
  const source = await readFile(new URL('../src/context/AppContext.jsx', import.meta.url), 'utf8');
  assert.match(source, /dataRevision/); assert.match(source, /reconcileAlertsRef\.current\?\.\(\)/);
  assert.match(source, /refreshNotifications\(\)/);
  const dialog = await readFile(new URL('../src/components/LiveTransactionDialog.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(dialog, /setAlerts|risk_score\s*:|risk_level\s*:/);
});
