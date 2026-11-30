// Snapshot of isolation_forest_v1_metrics.json; regression tests verify every field.
export const RETAIL_EVIDENCE = Object.freeze({
  model_version: '1.0.0', training_count: 7000, validation_count: 1500, test_count: 1500,
  excluded_without_label: 1, threshold: 90.6,
  validation_detection_rate: 0.9074, validation_false_positive_rate: 0.033,
  test_detection_rate: 0.8704, test_false_positive_rate: 0.0345,
});
// Separate evidence: Payments primary dataset release, not a labeled evaluation.
export const PAYMENTS_EVIDENCE = Object.freeze({
  version: 'payments-primary-no-calendar-1.0.0', fit: 199092, validation: 49614,
  threshold: 99.51, candidates: 488,
});
export const percent = (value) => `${(value * 100).toFixed(2)}%`;
// Educational arithmetic only. Backend risk_scoring.py owns production scoring.
export function exampleRisk(ruleScore, aiScore) {
  const score = Math.round((0.6 * ruleScore + 0.4 * aiScore) * 100) / 100;
  return { score, level: score < 50 ? 'LOW' : score < 75 ? 'MEDIUM' : 'HIGH' };
}
