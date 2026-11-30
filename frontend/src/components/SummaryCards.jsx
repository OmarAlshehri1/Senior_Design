import { formatCount, formatPercent, formatScore, isCount, percentOf } from '../dashboard/dashboardModels.js';

function Meter({ value, tone }) {
  if (value === null) return null;
  return <span className={`kpi-meter tone-${tone}`} aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></span>;
}

// Key audit metrics. Values come straight from the authoritative summary; a
// percentage appears only when its denominator exists.
export default function SummaryCards({ summary, riskCounts = null, attention = null, loading = false, assigned = false, highRiskPercentage = null }) {
  const total = summary?.totalTransactions;
  const evaluatedShare = percentOf(summary?.transactionsEvaluated, total);
  const scored = riskCounts ? riskCounts.low + riskCounts.medium + riskCounts.high : null;
  const highShare = scored !== null ? percentOf(riskCounts.high, scored) : (Number.isFinite(highRiskPercentage) ? highRiskPercentage : null);
  const breakdown = attention && attention.high !== null && attention.medium !== null
    ? `${formatCount(attention.high)} high · ${formatCount(attention.medium)} medium` : null;
  const items = [
    { key: 'total', label: assigned ? 'Assigned transactions' : 'Transactions', value: summary && formatCount(total), tone: 'primary',
      hint: assigned ? 'Linked to your audit work' : 'In the current dataset' },
    { key: 'evaluated', label: 'Evaluated', value: summary && formatCount(summary.transactionsEvaluated), tone: 'low',
      hint: evaluatedShare !== null ? `${formatPercent(evaluatedShare)} of ${assigned ? 'assigned' : 'all'} transactions` : 'No transactions yet', meter: evaluatedShare },
    { key: 'high', label: 'High risk', value: summary && formatCount(summary.highRiskTransactions), tone: 'high',
      hint: highShare !== null ? `${formatPercent(highShare)} of evaluated` : 'None evaluated yet', meter: highShare },
    { key: 'alerts', label: assigned ? 'Assigned alerts' : 'Active alerts', value: summary && formatCount(summary.activeAlerts), tone: 'medium',
      hint: assigned ? 'Active and assigned to you' : breakdown ?? 'Awaiting review in your scope' },
  ];
  const secondary = summary ? [
    riskCounts && { label: 'Medium risk', value: formatCount(riskCounts.medium), detail: scored ? formatPercent(percentOf(riskCounts.medium, scored)) : null },
    riskCounts && { label: 'Low risk', value: formatCount(riskCounts.low), detail: scored ? formatPercent(percentOf(riskCounts.low, scored)) : null },
    { label: 'Average risk score', value: isCount(summary.averageRiskScore) && summary.transactionsEvaluated ? formatScore(summary.averageRiskScore) : '—', detail: 'out of 100' },
  ].filter(Boolean) : [];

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
    {!loading && secondary.length > 0 && <dl className="kpi-secondary">
      {secondary.map((item) => <div key={item.label}><dt>{item.label}</dt><dd><strong>{item.value}</strong>{item.detail && <span>{item.detail}</span>}</dd></div>)}
    </dl>}
  </section>;
}
