import { formatCount, formatPercent, percentOf } from '../dashboard/dashboardModels.js';

function Meter({ value, tone }) {
  if (value === null) return null;
  return <span className={`kpi-meter tone-${tone}`} aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></span>;
}

// Key audit metrics. Values come straight from the authoritative summary; a
// percentage appears only when its denominator exists. Medium / Low, average
// risk and evaluation coverage live in the Risk distribution card.
export default function SummaryCards({ summary, riskCounts = null, attention = null, loading = false, assigned = false, highRiskPercentage = null, labels = {} }) {
  const total = summary?.totalTransactions;
  const evaluatedShare = percentOf(summary?.transactionsEvaluated, total);
  const scored = riskCounts ? riskCounts.low + riskCounts.medium + riskCounts.high : null;
  const highShare = scored !== null ? percentOf(riskCounts.high, scored) : (Number.isFinite(highRiskPercentage) ? highRiskPercentage : null);
  const breakdown = attention && attention.high !== null && attention.medium !== null
    ? `${formatCount(attention.high)} high · ${formatCount(attention.medium)} medium` : null;
  const items = [
    { key: 'total', label: assigned ? 'Assigned transactions' : 'Transactions', value: summary && formatCount(total), tone: 'primary',
      hint: null },
    { key: 'evaluated', label: labels.evaluated ?? 'Evaluated', value: summary && formatCount(summary.transactionsEvaluated), tone: 'low',
      hint: labels.evaluatedHint ?? (evaluatedShare !== null ? `${formatPercent(evaluatedShare)} evaluated` : 'No transactions yet'), meter: evaluatedShare },
    { key: 'high', label: 'High risk', value: summary && formatCount(summary.highRiskTransactions), tone: 'high',
      hint: labels.highHint ?? (highShare !== null ? `${formatPercent(highShare)} of evaluated` : 'None evaluated yet'), meter: highShare },
    { key: 'alerts', label: labels.alerts ?? (assigned ? 'Assigned alerts' : 'Active alerts'), value: summary && formatCount(summary.activeAlerts), tone: 'medium',
      hint: labels.alertsHint ?? breakdown },
  ];
  return <section className="kpi-section" aria-label="Audit overview" aria-busy={loading || undefined}>
    <dl className="kpi-grid">
      {items.map((item) => <div key={item.key} className={`kpi-card tone-${item.tone}${summary && item.key === 'high' && !summary.highRiskTransactions ? ' is-zero' : ''}`}>
        <dt>{item.label}</dt>
        <dd>
          <span className="kpi-value">{loading || !summary ? <span className="skeleton skeleton-value" aria-hidden="true" /> : item.value}</span>
          {!loading && summary && <span className="kpi-hint">{item.hint}</span>}
          {!loading && summary && item.meter !== undefined && <Meter value={item.meter} tone={item.tone} />}
        </dd>
      </div>)}
    </dl>
  </section>;
}
