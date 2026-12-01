import { formatCount, formatPercent, formatScore, isCount, percentOf } from '../dashboard/dashboardModels.js';

function Meter({ value, tone }) {
  if (value === null) return null;
  return <span className={`kpi-meter tone-${tone}`} aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></span>;
}

// Compact evaluation coverage: one progress bar and the three counts.
export function CoverageKpi({ coverage }) {
  if (!coverage || !coverage.total) return null;
  const [full, partial, none] = coverage.parts;
  return <div className="kpi-mini kpi-coverage">
    <dt>Evaluation coverage</dt>
    <dd>
      <span className="kpi-mini-value">{formatPercent(coverage.fullPercent)}<small>fully evaluated</small></span>
      <span className="kpi-coverage-bar" role="img" aria-label={coverage.parts.map((part) => `${part.label}: ${formatCount(part.value)}`).join('; ')}>
        {coverage.parts.map((part) => part.percent ? <span key={part.key} className={`is-${part.key}`} style={{ width: `${part.percent}%` }} /> : null)}
      </span>
      <span className="kpi-coverage-counts">
        <span className="is-full"><i aria-hidden="true" />Full <b>{formatCount(full.value)}</b></span>
        <span className="is-partial"><i aria-hidden="true" />Partial <b>{formatCount(partial.value)}</b></span>
        <span className="is-none"><i aria-hidden="true" />None <b>{formatCount(none.value)}</b></span>
      </span>
    </dd>
  </div>;
}

// Key audit metrics. Values come straight from the authoritative summary; a
// percentage appears only when its denominator exists. Secondary metrics sit in
// their own compact card row inside the same KPI section.
export default function SummaryCards({ summary, riskCounts = null, attention = null, loading = false, assigned = false, highRiskPercentage = null, coverage = null }) {
  const total = summary?.totalTransactions;
  const evaluatedShare = percentOf(summary?.transactionsEvaluated, total);
  const scored = riskCounts ? riskCounts.low + riskCounts.medium + riskCounts.high : null;
  const highShare = scored !== null ? percentOf(riskCounts.high, scored) : (Number.isFinite(highRiskPercentage) ? highRiskPercentage : null);
  const breakdown = attention && attention.high !== null && attention.medium !== null
    ? `${formatCount(attention.high)} high · ${formatCount(attention.medium)} medium` : null;
  const items = [
    { key: 'total', label: assigned ? 'Assigned transactions' : 'Transactions', value: summary && formatCount(total), tone: 'primary',
      hint: null },
    { key: 'evaluated', label: 'Evaluated', value: summary && formatCount(summary.transactionsEvaluated), tone: 'low',
      hint: evaluatedShare !== null ? `${formatPercent(evaluatedShare)} evaluated` : 'No transactions yet', meter: evaluatedShare },
    { key: 'high', label: 'High risk', value: summary && formatCount(summary.highRiskTransactions), tone: 'high',
      hint: highShare !== null ? `${formatPercent(highShare)} of evaluated` : 'None evaluated yet', meter: highShare },
    { key: 'alerts', label: assigned ? 'Assigned alerts' : 'Active alerts', value: summary && formatCount(summary.activeAlerts), tone: 'medium',
      hint: breakdown },
  ];
  const average = summary && isCount(summary.averageRiskScore) && summary.transactionsEvaluated ? summary.averageRiskScore : null;
  const secondary = summary ? [
    riskCounts && { key: 'medium', label: 'Medium risk', value: formatCount(riskCounts.medium), detail: scored ? formatPercent(percentOf(riskCounts.medium, scored)) : null, tone: 'medium', meter: scored ? percentOf(riskCounts.medium, scored) : null },
    riskCounts && { key: 'low', label: 'Low risk', value: formatCount(riskCounts.low), detail: scored ? formatPercent(percentOf(riskCounts.low, scored)) : null, tone: 'low', meter: scored ? percentOf(riskCounts.low, scored) : null },
    { key: 'average', label: 'Average risk score', value: average !== null ? formatScore(average) : '—', detail: '/100', tone: average === null ? 'neutral' : average >= 75 ? 'high' : average >= 50 ? 'medium' : 'low', meter: average },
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
    {!loading && secondary.length > 0 && <dl className={`kpi-secondary${coverage?.total ? ' has-coverage' : ''}`}>
      {secondary.map((item) => <div key={item.key} className={`kpi-mini tone-${item.tone}`}>
        <dt>{item.label}</dt>
        <dd><span className="kpi-mini-value">{item.value}{item.detail && <small>{item.detail}</small>}</span><Meter value={item.meter ?? null} tone={item.tone} /></dd>
      </div>)}
      <CoverageKpi coverage={coverage} />
    </dl>}
  </section>;
}
