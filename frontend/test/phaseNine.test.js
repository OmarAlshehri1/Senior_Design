// EXPO Phase 9: prominent risk warning, audit scope client, audit-data
// workspace, uploaded dashboard model, complete live-transaction input.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { createNewNotificationDetector, isRiskWarningNotification, nextRiskWarning } from '../src/notifications/notificationFeed.js';
import { createAuditScopeService, groupAssignments, auditScopeError, targetDetail } from '../src/management/auditScopeService.js';
import {
  CONNECTED_WORKSPACE, isUploaded, navigationLabel, readStoredWorkspace, resolveWorkspace, uploadedPageFor, uploadedWorkspace, writeStoredWorkspace,
} from '../src/workspace/workspace.js';
import { uploadedSummaryModel } from '../src/workspace/uploadedModels.js';
import { emptyLiveTransaction, LIVE_EXAMPLES, liveInputReadiness, liveTransactionPayload } from '../src/services/liveTransaction.js';

let vite, RiskWarning;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  ({ RiskWarning } = await vite.ssrLoadModule('/src/components/RiskWarningBanner.jsx'));
});
after(async () => { await vite?.close(); });

const note = (id, values = {}) => ({ id, type: 'HIGH_RISK_ALERT', priority: 'HIGH', title: 'High-risk alert created', message: 'A high-risk transaction requires priority review.', resourceType: 'ALERT', resourceId: `AL-${id}`, readAt: null, ...values });

test('risk warning comes only from confirmed unread MEDIUM/HIGH risk-alert notifications', () => {
  assert.equal(isRiskWarningNotification(note('1')), true);
  assert.equal(isRiskWarningNotification(note('2', { type: 'MEDIUM_RISK_ALERT', priority: 'NORMAL' })), true);
  // An Auditor's scope warning points at the transaction they may open.
  assert.equal(isRiskWarningNotification(note('3', { type: 'MEDIUM_RISK_ALERT', resourceType: 'TRANSACTION', resourceId: 'EXP-1' })), true);
  for (const values of [{ type: 'ALERT_ASSIGNED' }, { readAt: '2026-11-30T10:00:00Z' }, { resourceType: 'CASE' }, { resourceType: 'VENDOR' }, { resourceId: ' ' }, { type: 'SECURITY_ALERT', priority: 'HIGH' }, { type: 'CASE_COMMENT_ADDED', resourceType: 'CASE' }])
    assert.equal(isRiskWarningNotification(note('x', values)), false, JSON.stringify(values));
  // Nothing is derived from transaction risk fields or socket payloads.
  assert.equal(nextRiskWarning(null, [{ id: 't', risk_level: 'HIGH', risk_score: 99 }]), null);
});

test('HIGH outranks MEDIUM; later MEDIUM never replaces a visible HIGH; counts accumulate', () => {
  const medium = nextRiskWarning(null, [note('m1', { type: 'MEDIUM_RISK_ALERT', title: 'Medium-risk alert created' })]);
  assert.equal(medium.severity, 'MEDIUM');assert.equal(medium.additional, 0);
  const high = nextRiskWarning(medium, [note('h1')]);
  assert.equal(high.severity, 'HIGH');assert.equal(high.notification.id, 'h1');assert.equal(high.additional, 1);
  const kept = nextRiskWarning(high, [note('m2', { type: 'MEDIUM_RISK_ALERT' })]);
  assert.equal(kept.notification.id, 'h1');assert.equal(kept.additional, 2);
  const batch = nextRiskWarning(null, [note('m3', { type: 'MEDIUM_RISK_ALERT' }), note('h2'), note('a', { type: 'ALERT_ASSIGNED' })]);
  assert.equal(batch.notification.id, 'h2');assert.equal(batch.additional, 1);
  assert.equal(batch.title, 'High-risk alert created');
});

test('the warning baseline: existing unread risk notifications never raise a warning on first load', () => {
  const detector = createNewNotificationDetector();
  assert.deepEqual(detector.observe([note('old')]), []);
  assert.equal(nextRiskWarning(null, detector.observe([note('old')])), null);
  assert.equal(nextRiskWarning(null, detector.observe([note('old'), note('new')])).notification.id, 'new');
});

test('warning markup: severity text, Review and Dismiss; HIGH is assertive, MEDIUM is polite', () => {
  const render = (severity) => renderToStaticMarkup(createElement(RiskWarning, { reviewAvailable: true, warning: { severity, title: 'Alert created', message: 'Requires review.', additional: 2, notification: note('n') } }));
  const high = render('HIGH');
  assert.match(high, /risk-warning-high/);assert.match(high, /High risk/);assert.match(high, /role="alert"/);assert.match(high, /aria-live="assertive"/);
  assert.match(high, />Review</);assert.match(high, /Dismiss warning \(the alert stays open\)/);assert.match(high, /\+2 more new risk alerts/);
  const medium = render('MEDIUM');
  assert.match(medium, /risk-warning-medium/);assert.match(medium, /Medium risk/);assert.match(medium, /role="status"/);assert.match(medium, /aria-live="polite"/);
  assert.doesNotMatch(high + medium, /fraud|resolved/i);
  const noRoute = renderToStaticMarkup(createElement(RiskWarning, { reviewAvailable: false, warning: { severity: 'HIGH', title: 'x', additional: 0, notification: note('n') } }));
  assert.doesNotMatch(noRoute, />Review</, 'no Review action without an authorized route');
});

test('audit scope client sends referenced identifiers to the authoritative endpoints', async () => {
  const calls = [];
  const client = new Proxy({}, { get: (_, method) => async (path, body) => { calls.push([method, path, body]); return {}; } });
  const service = createAuditScopeService(client);
  await service.list('auditor 1');
  await service.assign('auditor-1', 'VENDOR', '42');
  await service.revoke('assignment/1');
  await service.search('CATEGORY', '  office ');
  assert.deepEqual(calls.map(([m, p]) => [m, p]), [['get', '/audit-scope/auditors/auditor%201'], ['post', '/audit-scope/auditors/auditor-1'], ['delete', '/audit-scope/assignments/assignment%2F1'], ['get', '/audit-scope/targets']]);
  assert.deepEqual(calls[1][2], { scope_type: 'VENDOR', target: '42' });
  assert.deepEqual(calls[3][2].query, { scope_type: 'CATEGORY', search: 'office', limit: 20 });
  const groups = groupAssignments([{ scope_type: 'VENDOR' }, { scope_type: 'CATEGORY' }, { scope_type: 'TRANSACTION' }, { scope_type: 'UNKNOWN' }]);
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])), { VENDOR: 1, CATEGORY: 1, TRANSACTION: 1 });
  assert.match(auditScopeError({ status: 409 }), /already assigned/);
  assert.match(auditScopeError({ status: 403 }), /your team/);
  assert.equal(targetDetail('VENDOR', { vendor_id: 'V-3', monitoring_status: 'NORMAL', dataset_active: true }), 'ID V-3');
  assert.match(targetDetail('TRANSACTION', { vendor_name: 'Vendor A', amount: 1500, currency: 'SAR', category: 'Equipment' }), /Vendor A · 1,500 SAR · Equipment/);
});

test('workspace is per identity, survives reload, and falls back when a source is no longer authorized', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.deepEqual(readStoredWorkspace(storage, 'u1'), CONNECTED_WORKSPACE);
  writeStoredWorkspace(storage, 'u1', uploadedWorkspace('acme-upload'));
  assert.deepEqual(readStoredWorkspace(storage, 'u1'), uploadedWorkspace('acme-upload'));
  assert.deepEqual(readStoredWorkspace(storage, 'u2'), CONNECTED_WORKSPACE, 'another identity never inherits it');
  store.set('audit-workspace:u3', JSON.stringify({ kind: 'uploaded', sourceId: '../../etc' }));
  assert.deepEqual(readStoredWorkspace(storage, 'u3'), CONNECTED_WORKSPACE);
  writeStoredWorkspace(storage, 'u1', CONNECTED_WORKSPACE);
  assert.equal(store.has('audit-workspace:u1'), false);
  const uploaded = uploadedWorkspace('acme-upload');
  assert.deepEqual(resolveWorkspace(uploaded, [{ id: 'acme-upload' }], 'success'), uploaded);
  assert.deepEqual(resolveWorkspace(uploaded, [{ id: 'other' }], 'success'), CONNECTED_WORKSPACE);
  assert.deepEqual(resolveWorkspace(uploaded, [], 'loading'), uploaded);
  assert.equal(isUploaded(CONNECTED_WORKSPACE), false);
  assert.equal(uploadedPageFor('/alerts'), 'Needs Review');assert.equal(uploadedPageFor('/vendors'), null);assert.equal(uploadedPageFor('/transactions/'), 'Transactions');
  assert.equal(navigationLabel({ to: '/alerts', label: 'Alerts' }, uploaded), 'Needs Review');
  assert.equal(navigationLabel({ to: '/alerts', label: 'Alerts' }, CONNECTED_WORKSPACE), 'Alerts');
});

test('uploaded dashboard model uses only returned Feed summary counts', () => {
  assert.equal(uploadedSummaryModel({ counts: {} }), null, 'no totals means no dashboard numbers');
  const model = uploadedSummaryModel({
    counts: { transactions: 200, completed: 180, pending: 15, blocked: 5, other_unprocessed: 0, failed_transactions: 40, open_exceptions: 20, in_review: 5, closed_exceptions: 15, combined_risk_scored: 150, combined_risk_unscored: 30 },
    rules: [{ rule_key: 'approval_limits', passed: 150, failed: 25, not_evaluated: 5, missing_or_unknown: 0 }],
    departments: [{ category: 'IT', currency: 'SAR', transactions: 50, failed_transactions: 10 }, { category: 'IT', currency: 'USD', transactions: 10, failed_transactions: 0 }, { category: null, currency: 'SAR', transactions: 140, failed_transactions: 30 }],
    currencies: [{ currency: 'SAR', transactions: 190, recorded_amount: '1000.50' }],
  });
  assert.equal(model.total, 200);assert.equal(model.processedPercent, 90);assert.equal(model.scoredPercent, 75);assert.equal(model.attention, 25);
  assert.deepEqual(model.processing.map((p) => [p.key, p.value]), [['done', 180], ['pending', 15], ['blocked', 5], ['other', 0]]);
  assert.deepEqual(model.evaluation.map((p) => [p.key, p.value]), [['scored', 150], ['unscored', 30], ['other', 20]]);
  assert.deepEqual(model.departments.map((d) => [d.name, d.transactions, d.flagged]), [['Uncategorized', 140, 30], ['IT', 60, 10]]);
  assert.deepEqual(model.rules.map((r) => [r.name, r.passed, r.failed, r.skipped]), [['Approval Limits', 150, 25, 5]]);
});

test('live examples fill every rule input; readiness mirrors backend eligibility without predicting outcomes', () => {
  assert.deepEqual(Object.values(LIVE_EXAMPLES).map((example) => example.label), ['Routine payment', 'Above approval limit', 'Unregistered supplier', 'Multiple control issues']);
  for (const example of Object.values(LIVE_EXAMPLES)) {
    const fields = example.fields();
    assert.doesNotMatch(JSON.stringify({ ...example, fields }), /guarantee|risk_level|risk_score|rule_results|high risk|medium risk/i);
    for (const key of ['timestamp', 'vendor_id', 'vendor_name', 'invoice_number', 'category', 'amount', 'currency', 'created_by', 'approved_by', 'approver_role', 'approval_limit']) assert.ok(String(fields[key] ?? '').trim(), `${example.label}: ${key}`);
    const form = { ...emptyLiveTransaction(), ...fields };
    assert.ok(liveInputReadiness(form).every((rule) => rule.ready), example.label);
    const payload = liveTransactionPayload(form);
    assert.ok(payload.timestamp && payload.approval_limit > 0 && payload.invoice_number);
  }
  assert.notEqual(LIVE_EXAMPLES.purchase.fields().invoice_number, LIVE_EXAMPLES.purchase.fields().invoice_number, 'each load gets its own invoice');
  const empty = liveInputReadiness(emptyLiveTransaction());
  assert.deepEqual(empty.map((rule) => rule.ready), [false, false, false, false, false]);
  assert.deepEqual(empty.find((rule) => rule.key === 'invoice_splitting').missing, ['timestamp', 'amount', 'approval_limit', 'vendor_id or vendor_name']);
  assert.equal(liveTransactionPayload(emptyLiveTransaction()).timestamp, null, 'an empty form never invents a timestamp');
});
