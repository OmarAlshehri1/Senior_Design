// Final EXPO product correction: one application, two data sources, simpler live input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionReference } from '../src/utils/presentation.js';
import { emptyLiveTransaction, LIVE_EXAMPLES, livePreflight, liveTransactionPayload } from '../src/services/liveTransaction.js';
import { adaptFeedPage, adaptFeedTransaction, feedRuleStatus } from '../src/workspace/uploadedModels.js';
import { adaptAmountBands } from '../src/services/dashboardService.js';
import { amountBandModel, bandLabel } from '../src/dashboard/dashboardModels.js';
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

test('risk by transaction size validates backend totals and never combines currencies', () => {
  const value = { currency: 'USD', excluded_other_currency: 2, bands: [
    { lower: 0, upper: 1000, transactions: 10, total_amount: 5000, low: 9, medium: 1, high: 0, unscored: 0 },
    { lower: 100000, upper: null, transactions: 4, total_amount: 900000, low: 0, medium: 3, high: 1, unscored: 0 }] };
  const model = amountBandModel(adaptAmountBands(value));
  assert.deepEqual(model.items.map((item) => item.label), ['Under $1K', '$100K+']);
  assert.equal(model.top.label, '$100K+'); assert.equal(model.elevated, 5); assert.equal(model.topShare, 80); assert.equal(model.excluded, 2);
  assert.throws(() => adaptAmountBands({ bands: [{ ...value.bands[0], low: 99 }] }), /unavailable/, 'parts must add up to the band total');
  assert.throws(() => adaptAmountBands({ bands: [] }));
  assert.equal(bandLabel(1000, 5000, 'USD'), '$1K–5K');
  assert.equal(bandLabel(0, 1000, 'SAR'), 'Under 1K SAR');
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
