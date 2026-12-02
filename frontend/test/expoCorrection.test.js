// Final EXPO product correction: one application, two data sources, simpler live input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionReference } from '../src/utils/presentation.js';
import { emptyLiveTransaction, LIVE_EXAMPLES, livePreflight, liveTransactionPayload } from '../src/services/liveTransaction.js';
import { adaptFeedPage, adaptFeedTransaction, feedRuleStatus } from '../src/workspace/uploadedModels.js';
import { adaptWorkProgress } from '../src/services/dashboardService.js';
import { WORK_PROGRESS } from './fixtures/workProgressData.js';
import { analyzeCompanyHistory, parseHistoryCsv } from '../src/model/companyHistory.js';
import { getNavigationState } from '../src/auth/navigationConfig.js';
import { activeSourceLabel, CONNECTED_WORKSPACE, uploadedWorkspace } from '../src/workspace/workspace.js';

test('live and synthetic EXPO IDs present like normal references while the stored ID keeps provenance', () => {
  assert.equal(transactionReference('EXPO-20261201-6BDE2EEC116745598A29'), 'TR-6BDE2EEC');
  assert.equal(transactionReference('EXPO-SYN-05e7a9caefe5946fca837847ac17b90b'), 'TR-05E7A9CA');
  assert.equal(transactionReference('PAY-8b03b1b8161836d1b93ff5fc40bcd8af'), 'TR-8B03B1B8');
  assert.equal(transactionReference('DEMO-001'), 'DEMO-001', 'unknown formats are never rewritten');
  assert.equal(transactionReference('EXPO-SHORT-1'), 'EXPO-SHORT-1');
});

test('preflight blocks submissions that would become Not Evaluated or lose the AI score', () => {
  const empty = livePreflight(emptyLiveTransaction());
  assert.ok(empty.includes('Vendor or vendor ID is required.'));
  assert.ok(empty.includes('Amount is required.'));
  for (const example of Object.values(LIVE_EXAMPLES)) {
    const form = { ...emptyLiveTransaction(), ...example.fields() };
    assert.deepEqual(livePreflight(form, { modelCurrency: 'USD' }), [], example.label);
    assert.equal(liveTransactionPayload(form).currency, 'USD');
  }
  const sar = { ...emptyLiveTransaction(), ...LIVE_EXAMPLES.purchase.fields(), currency: 'SAR' };
  assert.deepEqual(livePreflight(sar, { modelCurrency: 'USD' }), ['The AI model scores USD payments only. Use USD so combined risk can be calculated.']);
  assert.match(livePreflight({ ...sar, currency: 'USD', amount: '0' }).join(' '), /greater than zero/);
  assert.equal(emptyLiveTransaction().currency, 'USD', 'defaults to the active model currency');
});

test('uploaded records map into the shared transaction presentation without inventing values', () => {
  const row = { id: 'u1', record_id: 'ACME-1', vendor_name: 'Northwind', amount: '1250.50', currency: 'SAR', category: 'IT', source_date: '2026-11-28',
    processing_status: 'COMPLETED', risk_score: 76, risk_level: 'HIGH', rule_score: 80, ai_score: 70,
    rules: [{ rule_key: 'approval_limits', status: 'FAILED' }, { rule_key: 'ghost_vendors', status: 'PASSED' }] };
  const item = adaptFeedTransaction(row);
  assert.equal(item.reference, 'ACME-1'); assert.equal(item.amount, 1250.5); assert.equal(item.riskLevel, 'High Risk');
  assert.equal(item.ruleStatus, 'Review'); assert.deepEqual(item.failedRules, ['Approval Limits']);
  assert.equal(adaptFeedTransaction({ ...row, risk_score: null }).riskLevel, null, 'missing risk is never classified');
  assert.equal(feedRuleStatus({ processing_status: 'PENDING', rules: [] }), 'Processing');
  assert.equal(feedRuleStatus({ processing_status: 'COMPLETED', rules: [{ status: 'PASSED' }, { status: 'PASSED' }] }), 'Passed');
  assert.equal(feedRuleStatus({ processing_status: 'COMPLETED', rules: [{ status: 'NOT_EVALUATED' }] }), 'Not Evaluated');
  assert.equal(adaptFeedTransaction({ ...row, amount: null }).amount, null);
  assert.deepEqual(adaptFeedPage({ items: [row, null, { nope: 1 }], total: 3 }).items.map((value) => value.id), ['u1']);
});

test('audit progress accepts only consistent, role-matching backend counts', () => {
  const copy = (key) => JSON.parse(JSON.stringify(WORK_PROGRESS[key]));
  const admin = adaptWorkProgress(copy('admin'), 'ADMIN');
  assert.deepEqual(admin.alerts, { unassigned: 3544, inReview: 63, reviewed: 1, assigned: 64, demoReviewed: 0, demoInReview: 0 });
  assert.deepEqual([admin.cases.total, admin.cases.open, admin.cases.closed, admin.cases.overdue], [9, 2, 2, 0]);
  const team = adaptWorkProgress(copy('khalid'), 'SUPERVISOR');
  assert.equal(team.team.name, 'Procurement Audit');
  assert.deepEqual(team.members.map((m) => [m.name, m.assigned, m.reviewed, m.remaining]).slice(0, 2), [['Faisal Alotaibi', 7, 0, 7], ['Saad Alghamdi', 5, 0, 5]]);
  const own = adaptWorkProgress(copy('faisal'), 'AUDITOR');
  assert.deepEqual([own.alerts.assigned, own.alerts.reviewed, own.alerts.inReview, own.cases.open], [7, 0, 7, 1]);
  // A response for another scope is never drawn for this role (no organization or team data for an Auditor).
  assert.throws(() => adaptWorkProgress(copy('admin'), 'AUDITOR'), /unavailable/);
  assert.throws(() => adaptWorkProgress(copy('khalid'), 'AUDITOR'), /unavailable/);
  assert.throws(() => adaptWorkProgress(copy('faisal'), 'SUPERVISOR'), /unavailable/);
  assert.throws(() => adaptWorkProgress({ ...copy('faisal'), members: copy('khalid').members }, 'AUDITOR'), /unavailable/, 'member rows only for a team');
  assert.throws(() => adaptWorkProgress({ ...copy('faisal'), alerts: { unassigned: 5, in_review: 7, reviewed: 0, assigned: 7 } }, 'AUDITOR'), /unavailable/);
  // Totals must add up.
  assert.throws(() => adaptWorkProgress({ ...copy('faisal'), alerts: { unassigned: null, in_review: 7, reviewed: 1, assigned: 7 } }, 'AUDITOR'), /unavailable/);
  assert.throws(() => adaptWorkProgress({ ...copy('khalid'), cases: { ...copy('khalid').cases, total: 5 } }, 'SUPERVISOR'), /unavailable/);
  const badMember = copy('khalid'); badMember.members[0].remaining = 3;
  assert.throws(() => adaptWorkProgress(badMember, 'SUPERVISOR'), /unavailable/);
  assert.throws(() => adaptWorkProgress({ ...copy('turki'), cases: { ...copy('turki').cases, overdue: 1 } }, 'AUDITOR'), /unavailable/, 'a closed case is never overdue');
  assert.throws(() => adaptWorkProgress(null, 'ADMIN'), /unavailable/);
  // EXPO demonstration counts: optional, part of the totals, never larger than them.
  const demoAdmin = adaptWorkProgress(copy('admin_demo'), 'ADMIN');
  assert.deepEqual([demoAdmin.alerts.reviewed, demoAdmin.alerts.demoReviewed, demoAdmin.alerts.demoInReview], [1174, 1148, 0]);
  assert.equal(adaptWorkProgress(copy('khalid_demo'), 'SUPERVISOR').members[0].demoReviewed, 96);
  assert.equal(admin.alerts.demoReviewed, 0, 'older responses without demo fields still work');
  assert.throws(() => adaptWorkProgress({ ...copy('faisal_demo'), alerts: { ...copy('faisal_demo').alerts, demo_reviewed: 99 } }, 'AUDITOR'), /unavailable/);
  const badDemoMember = copy('khalid_demo'); badDemoMember.members[0].demo_reviewed = 99;
  assert.throws(() => adaptWorkProgress(badDemoMember, 'SUPERVISOR'), /unavailable/);
});

test('company history learns vendor, amount and category patterns for at most three simple charts', () => {
  const profile = analyzeCompanyHistory(parseHistoryCsv('vendor_name,expense_category,amount_sar\nAlpha,IT,100\nBeta,Travel,300\nAlpha,IT,200\nGamma,Office,50'));
  assert.deepEqual(profile.charts.map((chart) => chart.key), ['vendors', 'amounts', 'categories']);
  assert.equal(profile.chart.key, 'vendors', 'the original chart is kept');
  assert.deepEqual(profile.charts[2].items.map((item) => [item.name, item.count]), [['IT', 2], ['Office', 1], ['Travel', 1]]);
  const single = analyzeCompanyHistory(parseHistoryCsv('Vendor,Category,Department,Amount\nAlpha,IT,Ops,10\nBeta,IT,Ops,20'));
  assert.ok(!single.charts.some((chart) => chart.key === 'categories'), 'one category is not a distribution');
});

test('navigation is one product: one Import Transactions entry, no Feed Review or Analytics items', () => {
  for (const role of ['ADMIN', 'SUPERVISOR', 'AUDITOR']) {
    const links = getNavigationState(role).flatMap((group) => group.links);
    assert.equal(links.filter((link) => link.label === 'Import Transactions').length, 1);
    assert.ok(!links.some((link) => ['/feed-review', '/analytics'].includes(link.to)), role);
  }
  assert.equal(activeSourceLabel(CONNECTED_WORKSPACE, null), 'Connected system');
  assert.equal(activeSourceLabel(uploadedWorkspace('payments-dec-01.xlsx'), null), 'payments-dec-01.xlsx');
});
