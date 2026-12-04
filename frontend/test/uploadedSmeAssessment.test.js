import test from 'node:test';
import assert from 'node:assert/strict';
import { SAR_MODEL, uploadedAssessment, uploadedSummaryModel } from '../src/workspace/uploadedModels.js';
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
