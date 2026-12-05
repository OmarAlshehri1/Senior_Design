import test from 'node:test';
import assert from 'node:assert/strict';
import { latestImportPeriod, SAR_MODEL, summaryCoverage, uploadedAssessment, uploadedSummaryModel } from '../src/workspace/uploadedModels.js';
import { RETAIL_EVIDENCE } from '../src/model/modelEvidence.js';

const pilot = {
  id: 'x', record_id: 'EXP-2026-009775', amount: '34547.31', currency: 'SAR', vendor_name: 'Saudi Paper Manufacturing',
  ai_score: 88.89, anomaly_status: 'SCORED', rule_score: 20, risk_score: 47.56, risk_level: 'LOW',
  rules: [
    { rule_key: 'segregation_of_duties', status: 'PASSED' }, { rule_key: 'approval_limits', status: 'FAILED' },
    { rule_key: 'duplicate_payment', status: 'PASSED' }, { rule_key: 'invoice_splitting', status: 'PASSED' },
    { rule_key: 'ghost_vendors', status: 'PASSED' },
  ],
};

test('SAR model threshold is the saved retail model metric', () => {
  assert.equal(SAR_MODEL.threshold, RETAIL_EVIDENCE.threshold);
  assert.equal(SAR_MODEL.version, RETAIL_EVIDENCE.model_version);
});

test('uploaded SAR assessment classifies from the saved score and states saved values only', () => {
  const value = uploadedAssessment(pilot);
  assert.deepEqual(value.anomaly, { is_anomalous: false, threshold: 90.6 });
  assert.match(value.explanation, /SAR 34,547\.31 to Saudi Paper Manufacturing/);
  assert.match(value.explanation, /88\.89\/100, below the model's 90\.6 anomaly threshold/);
  assert.match(value.explanation, /1 of 5 failed \(Approval Limits\)/);
  assert.match(value.explanation, /60% × 20 \+ 40% × 88\.89 = 47\.56 \(Low Risk\)/);
  assert.equal(uploadedAssessment({ ...pilot, ai_score: 90.6 }).anomaly.is_anomalous, true);
});

test('records without a saved SAR model score are returned unchanged', () => {
  for (const record of [{ ...pilot, ai_score: null }, { ...pilot, anomaly_status: 'NOT_EVALUATED' }, { ...pilot, currency: 'USD' }]) {
    assert.equal(uploadedAssessment(record), record);
  }
});

test('summary model carries the server risk counts for large files', () => {
  const model = uploadedSummaryModel({
    counts: { transactions: 9583, completed: 9583, combined_risk_scored: 9448, combined_risk_unscored: 135 },
    risk: { scored: 9448, high: 0, medium: 467, low: 8981, unscored: 135, ai_scored: 9448, average_risk_score: '21.40' },
  });
  assert.deepEqual(model.risk, { counts: { low: 8981, medium: 467, high: 0 }, scored: 9448, aiScored: 9448, average: 21.4 });
  assert.equal(uploadedSummaryModel({ counts: { transactions: 1 } }).risk, null);
});

test('latest import period is the Riyadh calendar day of the newest arrival', () => {
  assert.deepEqual(latestImportPeriod('2026-12-04T16:57:12.123Z'),
    { period_start: '2026-12-03T21:00:00.000Z', period_end: '2026-12-04T21:00:00.000Z' });
  // 22:30 UTC is already the next day in Riyadh.
  assert.equal(latestImportPeriod('2026-12-04T22:30:00Z').period_start, '2026-12-04T21:00:00.000Z');
  assert.equal(latestImportPeriod(null), null);
  assert.equal(latestImportPeriod('not a date'), null);
});

test('summary coverage splits scored, partial and unprocessed records from server counts only', () => {
  const rule = (key, passed, failed, notEvaluated = 0) => ({ rule_key: key, passed, failed, not_evaluated: notEvaluated, missing_or_unknown: 0 });
  const report = { counts: { transactions: 9477, completed: 9477, combined_risk_scored: 9448 },
    rules: [rule('segregation_of_duties', 9168, 309), rule('invoice_splitting', 9187, 261, 29)] };
  assert.deepEqual(summaryCoverage(uploadedSummaryModel(report)),
    { totalTransactions: 9477, fullyEvaluated: 9448, partiallyEvaluated: 29, notEvaluated: 0 });
  // No rule ran for every unscored record: partial vs none cannot be told apart.
  const unknown = { ...report, rules: [rule('invoice_splitting', 9187, 261, 29)] };
  assert.equal(summaryCoverage(uploadedSummaryModel(unknown)), null);
});

test('list rows without rule rows take their rule status from saved coverage counts', async () => {
  const { feedRuleStatus } = await import('../src/workspace/uploadedModels.js');
  const row = (coverage) => ({ processing_status: 'COMPLETED', rules: null, coverage });
  assert.equal(feedRuleStatus(row({ total: 5, failed: 0, evaluated: 5, not_evaluated: 0 })), 'Passed');
  assert.equal(feedRuleStatus(row({ total: 5, failed: 1, evaluated: 5, not_evaluated: 0 })), 'Review');
  assert.equal(feedRuleStatus(row({ total: 5, failed: 0, evaluated: 4, not_evaluated: 1 })), 'Partial');
  assert.equal(feedRuleStatus(row({ total: 5, failed: 0, evaluated: 0, not_evaluated: 5 })), 'Not Evaluated');
  assert.equal(feedRuleStatus(row(null)), 'Not Evaluated');
  assert.equal(feedRuleStatus({ processing_status: 'PENDING', coverage: { total: 5, failed: 0, evaluated: 5 } }), 'Processing');
});

test('vendor model keeps server values per vendor and currency and rates the average saved risk score', async () => {
  const { uploadedVendorModel } = await import('../src/workspace/uploadedModels.js');
  const model = uploadedVendorModel({ transactions: 101, vendor_count: 2, vendors_truncated: false, case_data_available: false, vendors: [
    { vendor_id: 'V-1', vendor_name: 'Al-Bader Logistics Services', currency: 'SAR', transactions: 56, total_amount: '2641081.15', average_amount: '47162.16',
      min_amount: '18559.24', max_amount: '71949.74', scored: 56, high: 0, medium: 56, low: 0, unscored: 0, average_risk_score: '59.24', flagged: 56, open_exceptions: 56, in_review: 0, closed_exceptions: 0 },
    { vendor_id: 'V-2', vendor_name: 'Unilever Saudi Arabia', currency: 'SAR', transactions: 45, scored: 0, high: 0, medium: 0, low: 0, unscored: 45, average_risk_score: null, flagged: 0 },
  ] });
  assert.equal(model.rows[0].riskLevel, 'Medium Risk');
  assert.equal(model.rows[0].total, '2641081.15');
  assert.equal(model.rows[0].averageRisk, 59.24);
  assert.equal(model.rows[1].riskLevel, null, 'no saved scores means no risk level');
  const mostlyLow = uploadedVendorModel({ vendors: [{ vendor_id: 'V', currency: 'SAR', transactions: 661, scored: 661, medium: 17, low: 644, high: 0, average_risk_score: '19.22' }] });
  assert.equal(mostlyLow.rows[0].riskLevel, 'Low Risk');
  assert.equal(model.rows[1].averageRisk, null);
  assert.equal(model.caseData, false);
  assert.equal(uploadedVendorModel({}), null);
});
