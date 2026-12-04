const score = value => typeof value === 'number' && Number.isFinite(value) ? `${value}/100` : 'Unavailable';
const text = value => value ? String(value).replaceAll('_', ' ') : 'Unavailable';

// Missing anomaly flags never inherit the combined classification.
export default function AssessmentSummary({ assessment, includeCombined = true, heading = true }) {
  const ai = assessment.ai_score;
  const anomaly = assessment.anomaly?.is_anomalous ?? assessment.is_anomalous;
  const explanation = typeof assessment.explanation === 'string' ? assessment.explanation : assessment.explanation?.summary;
  return <div className="assessment-sections">
    <section className="assessment-section" aria-label="AI Assessment">{heading && <h3>AI Assessment</h3>}
      <dl className="key-values"><div><dt>Actual AI risk score</dt><dd>{score(ai)}</dd></div>
        <div><dt>Anomaly result</dt><dd>{ai == null ? 'Unavailable' : typeof anomaly === 'boolean' ? anomaly ? 'Anomalous' : 'Within model baseline' : 'Anomaly classification not returned'}</dd></div>
        {ai != null && assessment.anomaly?.threshold != null && <div><dt>Model anomaly threshold</dt><dd>{assessment.anomaly.threshold}</dd></div>}
      </dl>
      {ai == null && <p>AI score unavailable{assessment.unscored_reason ? `: ${text(assessment.unscored_reason)}` : '.'}</p>}
      <p>{explanation || 'Gemini explanation unavailable. The saved scores and control results remain authoritative.'}</p>
      <p className="muted">Anomaly score, not fraud probability. Contributing indicators are shown only when returned by the analysis.</p>
    </section>
    {includeCombined && <section className="assessment-section" aria-label="Combined Risk"><h3>Combined Risk</h3>
      <dl className="key-values"><div><dt>Combined risk score</dt><dd>{score(assessment.risk_score)}</dd></div><div><dt>Final classification</dt><dd>{assessment.risk_score == null ? 'Not scored' : text(assessment.risk_level)}</dd></div></dl>
      <p>60% accounting rule score + 40% AI score. The final classification comes from the saved combined score.</p>
      {assessment.risk_score == null && <p>Combined risk is unavailable until the required accounting controls and AI assessment are available.</p>}
    </section>}
  </div>;
}

export function AccountingOverview({ rules = [], ruleScore, ruleStatus }) {
  const passed = rules.filter(rule => rule.status === 'PASSED').length;
  const failed = rules.filter(rule => rule.status === 'FAILED').length;
  const overall = ruleStatus ? text(ruleStatus) : failed ? 'Requires review' : passed ? 'Evaluated controls passed' : 'Not evaluated';
  return <p className="muted">Overall: {overall} · Rule score {score(ruleScore)} · {passed} passed · {failed} failed · {Math.max(0, 5 - passed - failed)} not evaluated.</p>;
}
