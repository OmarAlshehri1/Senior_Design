import { useContext, useMemo, useState } from 'react';
import Forbidden from '../pages/Forbidden.jsx';
import useAuthorization from '../auth/useAuthorization.js';
import AppContext from '../context/contextStore.js';
import { analyticsService } from '../services/analyticsService.js';
import { PageHeader } from './ui/Layout.jsx';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import { auditActivityModel, coverageModel, formatCount, formatPercent, riskTrendModel, ruleViolationRanking } from '../dashboard/dashboardModels.js';
import { AuditActivity, Coverage, DashboardCard, DashboardEmpty, PeriodControl, RefreshNotice, RiskTrend, RuleViolations, SectionError, SectionSkeleton, TrendSummary } from '../dashboard/DashboardSections.jsx';
import '../dashboard/dashboard.css';

const EXCLUSION_LABELS = Object.freeze({
  MISSING_REQUIRED_FIELDS: 'Missing required fields', RULE_CONTEXT_UNAVAILABLE: 'Rule context unavailable',
  RULE_NOT_EVALUATED: 'Rule not evaluated', EVALUATION_SNAPSHOT_MISSING: 'No evaluation recorded',
});

export default function AuditAnalytics() {
  const { effectiveRole } = useAuthorization();
  return effectiveRole === 'AUDITOR' ? <Forbidden /> : <AnalyticsContent />;
}

// Per-control coverage and why controls were skipped, from the same response.
export function ControlCoverage({ coverage }) {
  const rules = coverage?.byRule ?? [];
  if (!rules.length) return <DashboardEmpty title="No per-control evaluation records are available." />;
  const reasons = new Map();
  for (const item of coverage.exclusions ?? []) {
    const key = item.ruleKey;
    if (!reasons.has(key)) reasons.set(key, []);
    reasons.get(key).push(`${EXCLUSION_LABELS[item.reason] ?? String(item.reason).replaceAll('_', ' ').toLowerCase()} (${formatCount(Number(item.transactionCount))})`);
  }
  return <div className="table-wrap"><table className="data-table control-coverage-table">
    <thead><tr><th>Control</th><th className="numeric">Evaluated</th><th className="numeric">Not evaluated</th><th className="numeric">Coverage</th><th>Why it was skipped</th></tr></thead>
    <tbody>{rules.map((rule) => <tr key={rule.ruleKey}>
      <td data-label="Control">{rule.ruleName ?? rule.ruleKey}</td>
      <td data-label="Evaluated" className="numeric">{formatCount(Number(rule.evaluatedTransactions))}</td>
      <td data-label="Not evaluated" className="numeric">{formatCount(Number(rule.notEvaluatedTransactions))}</td>
      <td data-label="Coverage" className="numeric">{Number.isFinite(Number(rule.coveragePercentage)) ? formatPercent(Number(rule.coveragePercentage)) : '—'}</td>
      <td data-label="Why it was skipped" className="muted">{reasons.get(rule.ruleKey)?.join('; ') || 'Not skipped'}</td>
    </tr>)}</tbody>
  </table></div>;
}

function AnalyticsContent() {
  const [period, setPeriod] = useState('30_DAYS');
  const dataRevision = useContext(AppContext)?.dataRevision ?? 0;
  const analytics = useAuthoritativeResource(({ signal }) => analyticsService.getOverview(period, { signal }),
    { requestKey: period, refreshKey: dataRevision, errorMessage: 'Audit analytics are unavailable.' });
  const shownPeriod = analytics.dataKey ?? period;
  const trend = useMemo(() => (analytics.data ? riskTrendModel(analytics.data) : null), [analytics.data]);
  const ranking = useMemo(() => (analytics.data ? ruleViolationRanking(analytics.data) : null), [analytics.data]);
  const activity = useMemo(() => (analytics.data ? auditActivityModel(analytics.data) : null), [analytics.data]);
  const coverage = useMemo(() => (analytics.data ? coverageModel(analytics.data.coverage) : null), [analytics.data]);
  // A backend denial always wins over any previously loaded analytics.
  if (analytics.errorStatus === 403) return <Forbidden />;
  const stale = analytics.stale ? ' is-stale' : '';
  const ready = analytics.data !== null;
  const body = (title, render, skeleton = 'chart') => (ready ? <>{render()}<RefreshNotice error={analytics.refreshError} onRetry={analytics.retry} /></>
    : <SectionSkeleton label={`Loading ${title.toLowerCase()}…`} variant={skeleton} />);

  return <section className="analytics-page" aria-labelledby="audit-analytics-heading">
    <PageHeader eyebrow="Assurance analytics" title={<span id="audit-analytics-heading">Audit Coverage &amp; Risk Trends</span>}

      actions={<PeriodControl value={period} onChange={setPeriod} />} />
    {analytics.data === null && analytics.status === 'error'
      ? <div className="dash-card"><SectionError title="Audit analytics unavailable" error={analytics.error} onRetry={analytics.retry} /></div>
      : <div className="dash-grid analytics-grid">
        <DashboardCard id="analytics-trend-heading" className={`area-full${stale}`} title="Risk trend" refreshing={analytics.refreshing}
          >
          {body('Risk trend', () => <><RiskTrend compact trend={trend} period={shownPeriod} />{trend.observations.length >= 3 && <TrendSummary trend={trend} />}</>)}
        </DashboardCard>
        <DashboardCard id="analytics-rules-heading" className={`area-rules${stale}`} title="Control violations" refreshing={analytics.refreshing}
          >
          {body('Control violations', () => <RuleViolations compact ranking={ranking} period={shownPeriod} />, 'rows')}
        </DashboardCard>
        <DashboardCard id="analytics-coverage-heading" className={`area-coverage${stale}`} title="Evaluation coverage" refreshing={analytics.refreshing}
          >
          {body('Evaluation coverage', () => <Coverage compact coverage={coverage} />, 'rows')}
        </DashboardCard>
        <DashboardCard id="analytics-controls-heading" className={`area-rules${stale}`} title="Coverage by control" refreshing={analytics.refreshing}
          >
          {body('Coverage by control', () => <ControlCoverage coverage={analytics.data.coverage} />, 'rows')}
        </DashboardCard>
        <DashboardCard id="analytics-activity-heading" className={`area-coverage${stale}`} title="Audit outcomes" refreshing={analytics.refreshing}
          >
          {body('Audit outcomes', () => activity.alerts || activity.closed ? <AuditActivity compact activity={activity} period={shownPeriod} /> : <p className="dash-note">0 alerts · 0 closed cases</p>, 'rows')}
        </DashboardCard>
      </div>}
  </section>;
}
