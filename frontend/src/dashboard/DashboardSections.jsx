import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import DonutChart from '../components/DonutChart.jsx';
import AlertsList from '../components/AlertsList.jsx';
import { ErrorState } from '../components/RequestStateView.jsx';
import { SegmentedControl } from '../components/ui/Filters.jsx';
import { ArrowRightIcon, ChevronDownIcon, ClipboardCheckIcon, FolderIcon, GaugeIcon, ListIcon, AlertIcon, CheckShieldIcon } from '../components/icons.jsx';
import RiskTrendChart from './RiskTrendChart.jsx';
import { DASHBOARD_PERIODS, formatCount, formatPercent, formatScore, periodLabel, shortDate } from './dashboardModels.js';
import { formatDateOnly } from '../utils/dateTime.js';

// One card surface for every Dashboard section, with a local refresh state.
export function DashboardCard({ id, title, description, actions, className = '', refreshing = false, children, footer }) {
  return <section className={`dash-card${className ? ` ${className}` : ''}${refreshing ? ' is-refreshing' : ''}`} aria-labelledby={id} aria-busy={refreshing || undefined}>
    {refreshing && <span className="dash-card-progress" aria-hidden="true" />}
    <header className="dash-card-header">
      <div className="dash-card-heading"><h2 id={id}>{title}</h2>{description && <p>{description}</p>}</div>
      {actions && <div className="dash-card-actions">{actions}</div>}
    </header>
    <div className="dash-card-body">{children}</div>
    {footer && <footer className="dash-card-footer">{footer}</footer>}
  </section>;
}

export function SectionSkeleton({ label, variant = 'chart' }) {
  return <div className={`dash-skeleton is-${variant}`} role="status" aria-live="polite">
    <span className="sr-only">{label}</span>
    {variant === 'rows'
      ? Array.from({ length: 5 }, (_, index) => <span key={index} className="skeleton" aria-hidden="true" />)
      : <span className="skeleton" aria-hidden="true" />}
  </div>;
}

export function SectionError({ title, error, onRetry }) {
  return <ErrorState compact title={title} message={error} onRetry={onRetry} />;
}

// A failed background refresh keeps the last authoritative data on screen.
export function RefreshNotice({ error, onRetry }) {
  if (!error) return null;
  return <p className="dash-refresh-notice" role="status">Couldn&apos;t refresh. Showing the last loaded data.
    {onRetry && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRetry()}>Retry</button>}</p>;
}

export function DashboardEmpty({ title, children }) {
  return <div className="dash-empty" role="status"><p className="dash-empty-title">{title}</p>{children && <p>{children}</p>}</div>;
}

export function InsightsStrip({ insights }) {
  if (!insights.length) return null;
  const icons = { high: AlertIcon, medium: GaugeIcon, low: CheckShieldIcon, info: ClipboardCheckIcon };
  return <section className="dash-insights" aria-label="Key insights">
    <ul>{insights.map((insight) => {
      const Icon = icons[insight.tone] ?? ClipboardCheckIcon;
      return <li key={insight.key} className={`tone-${insight.tone}`}><span className="dash-insight-icon" aria-hidden="true"><Icon width={15} height={15} /></span>{insight.text}</li>;
    })}</ul>
  </section>;
}

// Evaluation coverage as one progress bar with Full / Partial / None counts.
export function CoverageMeter({ coverage }) {
  if (!coverage || !coverage.total) return null;
  const [full, partial, none] = coverage.parts;
  return <div className="dist-metric dist-coverage">
    <span className="dist-metric-label">Evaluation coverage</span>
    <strong className="dist-metric-value">{formatPercent(coverage.fullPercent)}<small>fully evaluated</small></strong>
    <span className="kpi-coverage-bar" role="img" aria-label={coverage.parts.map((part) => `${part.label}: ${formatCount(part.value)}`).join('; ')}>
      {coverage.parts.map((part) => part.percent ? <span key={part.key} className={`is-${part.key}`} style={{ width: `${part.percent}%` }} /> : null)}
    </span>
    <span className="kpi-coverage-counts">
      <span className="is-full"><i aria-hidden="true" />Full <b>{formatCount(full.value)}</b></span>
      <span className="is-partial"><i aria-hidden="true" />Partial <b>{formatCount(partial.value)}</b></span>
      <span className="is-none"><i aria-hidden="true" />None <b>{formatCount(none.value)}</b></span>
    </span>
  </div>;
}

// Average risk score on the Low / Medium (50) / High (75) scale.
export function AverageMeter({ average }) {
  if (!Number.isFinite(average)) return null;
  const tone = average >= 75 ? 'high' : average >= 50 ? 'medium' : 'low';
  return <div className={`dist-metric dist-average tone-${tone}`}>
    <span className="dist-metric-label">Average risk score</span>
    <strong className="dist-metric-value">{formatScore(average)}<small>/100</small></strong>
    <span className="dash-average-scale" aria-hidden="true"><span style={{ left: `${Math.min(100, Math.max(0, average))}%` }} /></span>
    <span className="dist-scale-legend" aria-hidden="true"><span>Low</span><span>Medium 50</span><span>High 75</span></span>
  </div>;
}

// One combined card: donut with High / Medium / Low, then the average risk
// score and evaluation coverage underneath. Every value is authoritative.
export function RiskDistribution({ riskCounts, riskOverview, summary, assigned, coverage = null, average }) {
  const total = riskCounts.low + riskCounts.medium + riskCounts.high;
  const averageValue = average !== undefined ? average
    : summary && summary.transactionsEvaluated > 0 && Number.isFinite(summary.averageRiskScore) ? summary.averageRiskScore : null;
  // One-decimal shares, consistent with the KPI row.
  const precise = total ? Object.fromEntries(['low', 'medium', 'high'].map((level) => [level, Math.round((riskCounts[level] / total) * 1000) / 10])) : riskOverview;
  const metrics = (Number.isFinite(averageValue) || coverage?.total) && <div className="dist-metrics">
    <AverageMeter average={averageValue} />
    <CoverageMeter coverage={coverage} />
  </div>;
  return <div className="dash-distribution is-combined">
    {total === 0
      ? <DashboardEmpty title={assigned ? 'No evaluated assigned transactions yet.' : 'No evaluated transactions yet.'}>Risk levels appear once transactions are evaluated.</DashboardEmpty>
      : <DonutChart counts={riskCounts} percentages={precise} total={total} />}
    {metrics}
  </div>;
}

// Audit work progress. Every value is the backend's role-scoped count; the
// component only lays it out. Alert reviews and cases are labelled separately.
const CASE_PARTS = Object.freeze([
  ['open', 'Open'], ['investigating', 'Investigating'], ['escalated', 'Escalated'],
  ['resolved', 'Resolved'], ['resolutionRequested', 'Resolution requested'], ['closed', 'Closed'],
]);
const ALWAYS_SHOWN = new Set(['open', 'investigating', 'resolutionRequested', 'closed']);
const plural = (value, one, many) => `${formatCount(value)} ${value === 1 ? one : many}`;
// EXPO demonstration states are included in the totals and labelled wherever they count.
const demoHint = (demo, fallback) => (demo > 0 ? `incl. ${formatCount(demo)} demo` : fallback);

export function ProgressStats({ items }) {
  return <dl className="progress-stats">{items.map((item) => <div key={item.key} className={`progress-stat is-${item.key}${item.alert ? ' is-alerting' : ''}`}>
    <dt>{item.swatch && <i aria-hidden="true" />}{item.label}</dt>
    <dd>{formatCount(item.value)}<small>{item.hint}</small></dd>
  </div>)}</dl>;
}

function CaseStrip({ cases, label }) {
  const parts = CASE_PARTS.filter(([key]) => ALWAYS_SHOWN.has(key) || cases[key] > 0).map(([key, name]) => [key, name, cases[key]]);
  return <div className="progress-cases">
    <span className="progress-cases-label">{label}</span>
    {cases.total === 0 ? <span className="progress-cases-none">None</span>
      : <ul aria-label={`${label}: ${parts.map(([, name, value]) => `${name} ${formatCount(value)}`).join(', ')}`}>
        {parts.map(([key, name, value]) => <li key={key} className={`is-${key}${value ? '' : ' is-zero'}`}>{name} <b>{formatCount(value)}</b></li>)}
      </ul>}
  </div>;
}

// Cases as a compact horizontal bar chart: Open / In progress / Closed, each
// bar sized by its share of the scope's cases, with the count beside it.
function CaseBars({ cases, label }) {
  const inProgress = cases.investigating + cases.escalated + cases.resolved + cases.resolutionRequested;
  const detail = [['Investigating', cases.investigating], ['Escalated', cases.escalated], ['Resolved', cases.resolved], ['Resolution requested', cases.resolutionRequested]]
    .filter(([, value]) => value > 0).map(([name, value]) => `${name} ${formatCount(value)}`).join(', ');
  const rows = [['open', 'Open', cases.open, null], ['progress', 'In progress', inProgress, detail || null], ['closed', 'Closed', cases.closed, null]];
  return <div className="progress-cases case-bars">
    <div className="case-bars-head"><span className="progress-cases-label">{label}</span><span className="case-bars-total"><b>{formatCount(cases.total)}</b> total</span></div>
    <ul className="case-bars-list" aria-label={`${label}: ${formatCount(cases.total)} total; ${rows.map(([, name, value, more]) => `${name} ${formatCount(value)}${more ? ` (${more})` : ''}`).join('; ')}`}>
      {rows.map(([key, name, value, more]) => <li key={key} className={`is-${key}${value ? '' : ' is-zero'}`} title={more ?? undefined}>
        <span className="case-bar-label">{name}</span>
        <span className="case-bar-track" aria-hidden="true"><span style={{ width: `${cases.total ? (value / cases.total) * 100 : 0}%` }} /></span>
        <b className="case-bar-count">{formatCount(value)}</b>
      </li>)}
    </ul>
  </div>;
}

function OrganizationProgress({ data }) {
  const { alerts, cases } = data;
  const segments = [['needs', 'Needs review', alerts.unassigned], ['review', 'In review', alerts.inReview], ['done', 'Reviewed', alerts.reviewed]];
  const total = segments.reduce((sum, [, , value]) => sum + value, 0);
  return <>
    <ProgressStats items={[
      { key: 'needs', label: 'Needs review', value: alerts.unassigned, hint: 'unassigned alerts', swatch: true },
      { key: 'review', label: 'In review', value: alerts.inReview, hint: demoHint(alerts.demoInReview, 'assigned alerts'), swatch: true },
      { key: 'done', label: 'Reviewed', value: alerts.reviewed, hint: demoHint(alerts.demoReviewed, 'alerts'), swatch: true },
      { key: 'overdue', label: 'Overdue', value: cases.overdue, hint: 'cases', alert: cases.overdue > 0 },
    ]} />
    <div className="progress-pipeline">
      <span className="progress-stack" role="img" aria-label={`Alert reviews: ${segments.map(([, name, value]) => `${name} ${formatCount(value)}`).join('; ')}${alerts.demoReviewed > 0 ? `; ${formatCount(alerts.demoReviewed)} of the reviewed are EXPO demonstration reviews` : ''}`}>
        {total > 0 && segments.map(([key, , value]) => value ? <span key={key} className={`is-${key}`} style={{ flexGrow: value }} /> : null)}
      </span>
      <span className="progress-pipeline-caption"><span>Alert reviews</span><b>{formatCount(alerts.reviewed)} of {formatCount(total)} reviewed{alerts.demoReviewed > 0 ? ` (${formatCount(alerts.demoReviewed)} demo)` : ''}</b></span>
    </div>
    <CaseBars cases={cases} label="Cases" />
  </>;
}

const MEMBER_ROWS = 5;
function TeamProgress({ data }) {
  const { alerts, cases } = data;
  const active = data.members.filter((member) => member.assigned > 0 || member.openCases > 0 || member.closedCases > 0);
  const shown = active.slice(0, MEMBER_ROWS);
  const max = Math.max(1, ...shown.map((member) => member.assigned));
  return <>
    <ProgressStats items={[
      { key: 'assigned', label: 'Assigned', value: alerts.assigned, hint: 'alerts' },
      { key: 'done', label: 'Reviewed', value: alerts.reviewed, hint: demoHint(alerts.demoReviewed, 'alerts') },
      { key: 'review', label: 'Remaining', value: alerts.inReview, hint: demoHint(alerts.demoInReview, 'alerts') },
      { key: 'overdue', label: 'Overdue', value: cases.overdue, hint: 'cases', alert: cases.overdue > 0 },
    ]} />
    {shown.length === 0 ? <DashboardEmpty title="No assigned work in your team yet." />
      : <ol className="progress-members" aria-label="Alert reviews by team member">{shown.map((member) => {
        const status = member.assigned === 0 ? 'No alerts' : member.remaining === 0 ? 'Done' : `${formatCount(member.remaining)} left`;
        return <li key={member.id} className={member.overdueCases ? 'has-overdue' : undefined}
          title={member.demoReviewed ? `${formatCount(member.demoReviewed)} of ${formatCount(member.reviewed)} reviewed are EXPO demonstration reviews` : undefined}>
          <span className="progress-member-name" title={member.name}>{member.name}</span>
          <span className="progress-member-track" role="img"
            aria-label={`${member.name}: ${formatCount(member.reviewed)} of ${formatCount(member.assigned)} alerts reviewed, ${formatCount(member.remaining)} remaining${member.demoReviewed ? `, including ${formatCount(member.demoReviewed)} demonstration reviews` : ''}${member.overdueCases ? `, ${plural(member.overdueCases, 'overdue case', 'overdue cases')}` : ''}`}>
            <span className="progress-member-bar" style={{ width: `${(member.assigned / max) * 100}%` }}>
              {member.reviewed > 0 && <span className="is-done" style={{ flexGrow: member.reviewed }} />}
              {member.remaining > 0 && <span className="is-review" style={{ flexGrow: member.remaining }} />}
            </span>
          </span>
          <span className={`progress-member-count${member.assigned > 0 && member.remaining === 0 ? ' is-complete' : ''}`}>
            {member.assigned > 0 && <small>{formatCount(member.reviewed)}/{formatCount(member.assigned)}</small>}{status}
          </span>
          {member.overdueCases > 0 && <span className="progress-member-flag">{formatCount(member.overdueCases)} overdue</span>}
        </li>;
      })}</ol>}
    {active.length > shown.length && <p className="dash-note">+{formatCount(active.length - shown.length)} more on Team</p>}
    <CaseStrip cases={cases} label="Team cases" />
  </>;
}

function OwnProgress({ data }) {
  const { alerts, cases } = data;
  const percent = alerts.assigned ? Math.round((alerts.reviewed / alerts.assigned) * 100) : 0;
  return <>
    <ProgressStats items={[
      { key: 'assigned', label: 'Assigned', value: alerts.assigned, hint: 'alerts' },
      { key: 'done', label: 'Reviewed', value: alerts.reviewed, hint: demoHint(alerts.demoReviewed, 'alerts') },
      { key: 'review', label: 'Remaining', value: alerts.inReview, hint: demoHint(alerts.demoInReview, 'alerts') },
      { key: 'overdue', label: 'Overdue', value: cases.overdue, hint: 'cases', alert: cases.overdue > 0 },
    ]} />
    {alerts.assigned === 0 ? <DashboardEmpty title="No alerts assigned to you." />
      : <div className="progress-own">
        <span className="progress-own-label">Reviewed</span>
        <span className="progress-own-track" role="progressbar" aria-label="Assigned alerts reviewed" aria-valuemin={0}
          aria-valuemax={alerts.assigned} aria-valuenow={alerts.reviewed} aria-valuetext={`${formatCount(alerts.reviewed)} of ${formatCount(alerts.assigned)}`}>
          <span style={{ width: `${percent}%` }} />
        </span>
        <span className="progress-own-count">{formatCount(alerts.reviewed)} / {formatCount(alerts.assigned)}</span>
      </div>}
    <CaseBars cases={cases} label="My cases" />
  </>;
}

export function WorkProgress({ data }) {
  const View = data.scope === 'ORGANIZATION' ? OrganizationProgress : data.scope === 'TEAM' ? TeamProgress : OwnProgress;
  return <div className={`work-progress is-${data.scope.toLowerCase()}`}><View data={data} /></div>;
}

export function PeriodControl({ value, onChange, disabled }) {
  return <div className="dash-period"><SegmentedControl label="Period" value={value} onChange={onChange} disabled={disabled}
    options={DASHBOARD_PERIODS.map((period) => ({ value: period.value, label: period.label }))} /></div>;
}

export function TrendSummary({ trend }) {
  if (!trend.observations.length) return null;
  return <dl className="dash-facts">
    <div><dt>Latest</dt><dd>{formatScore(trend.latest.average)}<span>{shortDate(trend.latest.date)}</span></dd></div>
    <div><dt>Peak</dt><dd>{formatScore(trend.peak.average)}<span>{shortDate(trend.peak.date)}</span></dd></div>
    <div><dt>Days with observations</dt><dd>{formatCount(trend.observations.length)}<span>of {formatCount(trend.totalDays)}</span></dd></div>
  </dl>;
}

export function RiskTrend({ trend, period, compact = false }) {
  if (compact && trend.observations.length < 3) return <DashboardEmpty title={trend.observations.length ? `${trend.observations.length} days with observations` : 'No recent risk observations'} />;
  if (!trend.observations.length) return <DashboardEmpty title={`No risk observations in the ${periodLabel(period)}.`}>
    {period !== '90_DAYS' ? 'Try a longer period. ' : ''}Days are plotted only when evaluations were recorded.</DashboardEmpty>;
  return <>
    <RiskTrendChart model={trend} period={period} label={`Daily average risk score, ${periodLabel(period)}`} />
    <div className="trend-legend" aria-hidden="true">
      <span className="is-line">Average risk score</span>
      <span className="is-high">High threshold (75)</span>
      <span className="is-medium">Medium threshold (50)</span>
    </div>
    {trend.observations.length < 3 && <p className="dash-note">Only {trend.observations.length === 1 ? 'one day' : 'two days'} in this period {trend.observations.length === 1 ? 'has' : 'have'} recorded evaluations. Gaps are not filled in.</p>}
  </>;
}

function MiniColumns({ daily, label }) {
  const max = Math.max(0, ...daily.map((day) => day.value));
  if (!daily.length) return null;
  return <div className="mini-columns" role="img" aria-label={label}>
    {daily.map((day) => <span key={day.date} title={`${formatDateOnly(day.date)}: ${formatCount(day.value)}`}
      style={{ height: `${max ? Math.max(day.value ? 8 : 0, (day.value / max) * 100) : 0}%` }} className={day.value ? undefined : 'is-zero'} />)}
  </div>;
}

export function RuleViolations({ ranking, period, compact = false }) {
  const [open, setOpen] = useState(null);
  const baseId = useId();
  if (compact && ranking.total === 0) return <div className="dash-controls-clear"><p><CheckShieldIcon width={18} height={18} aria-hidden="true" />No control violations</p><ul>{ranking.items.map((rule) => <li key={rule.ruleKey}>{rule.ruleName}<span className="sr-only">: 0 violations</span></li>)}</ul></div>;
  if (ranking.total === 0) return <>
    <DashboardEmpty title={`No control violations in the ${periodLabel(period)}.`}>All five accounting controls are listed below with zero failed results.</DashboardEmpty>
    <ol className="rule-ranking is-quiet">{ranking.items.map((rule) => <li key={rule.ruleKey}><span className="rule-name">{rule.ruleName}</span><span className="rule-count">0</span></li>)}</ol>
  </>;
  return <ol className="rule-ranking">
    {ranking.items.map((rule, index) => {
      const expanded = open === rule.ruleKey;
      const panelId = `${baseId}-${rule.ruleKey}`;
      return <li key={rule.ruleKey} className={expanded ? 'is-open' : undefined}>
        <button type="button" className="rule-row" aria-expanded={expanded} aria-controls={panelId}
          onClick={() => setOpen(expanded ? null : rule.ruleKey)}
          aria-label={`${rule.ruleName}: ${formatCount(rule.total)} violations, ${formatPercent(rule.share ?? 0)} of all violations. ${expanded ? 'Hide' : 'Show'} daily detail.`}>
          <span className="rule-rank" aria-hidden="true">{index + 1}</span>
          <span className="rule-name">{rule.ruleName}</span>
          <span className="rule-count">{formatCount(rule.total)}</span>
          <span className="rule-share">{rule.share !== null ? formatPercent(rule.share) : '—'}</span>
          <ChevronDownIcon className="rule-chevron" width={16} height={16} aria-hidden="true" />
          <span className="rule-bar" aria-hidden="true"><span style={{ width: `${rule.relative * 100}%` }} /></span>
        </button>
        {expanded && <div className="rule-detail" id={panelId}>
          <MiniColumns daily={rule.daily.map((day) => ({ date: day.date, value: day.violations }))} label={`Daily violations for ${rule.ruleName}`} />
          <p>{rule.daysWithViolations
            ? <>Recorded on {formatCount(rule.daysWithViolations)} of {formatCount(rule.daily.length)} days{rule.peakDay ? <>; most on {formatDateOnly(rule.peakDay.date)} ({formatCount(rule.peakDay.violations)})</> : null}.</>
            : 'No failed results in this period.'}</p>
        </div>}
      </li>;
    })}
  </ol>;
}

export function Coverage({ coverage, compact = false }) {
  if (!coverage) return <DashboardEmpty title="Coverage is unavailable." />;
  if (coverage.total === 0) return <DashboardEmpty title="No stored transactions to evaluate yet." />;
  return <div className="coverage">
    <p className="coverage-headline"><strong>{formatPercent(coverage.fullPercent)}</strong> {compact ? 'fully evaluated' : 'fully evaluated by all five controls'}</p>
    <div className="coverage-bar" role="img" aria-label={coverage.parts.map((part) => `${part.label}: ${formatCount(part.value)} (${formatPercent(part.percent)})`).join('; ')}>
      {coverage.parts.map((part) => part.percent ? <span key={part.key} className={`is-${part.key}`} style={{ width: `${part.percent}%` }} /> : null)}
    </div>
    <ul className="coverage-legend">
      {coverage.parts.map((part) => <li key={part.key} className={`is-${part.key}`}>
        <span className="coverage-swatch" aria-hidden="true" />
        <span className="coverage-label">{compact && part.key === 'partial' ? 'Partial' : part.label}{!compact && <small>{part.description}</small>}</span>
        <span className="coverage-value">{formatCount(part.value)}<small>{formatPercent(part.percent)}</small></span>
      </li>)}
    </ul>
    {coverage.topReasons.length > 0 && (!compact || coverage.parts.some((part) => part.key !== 'full' && part.value > 0)) && <p className="dash-note">{compact ? <>Skipped: {coverage.topReasons[0].label} · {formatCount(coverage.topReasons[0].checks)} checks</> : <>Most common reason a control was skipped: {coverage.topReasons[0].label.toLowerCase()} ({formatCount(coverage.topReasons[0].checks)} checks). Skipped controls are never counted as passed.</>}</p>}
  </div>;
}

export function AuditActivity({ activity, period, compact = false }) {
  return <div className="activity">
    <dl className="activity-stats">
      <div><dt>Alerts created</dt><dd>{formatCount(activity.alerts)}</dd></div>
      <div className={`is-confirmed${activity.confirmed ? ' has-value' : ''}`}><dt>Confirmed issues</dt><dd>{formatCount(activity.confirmed)}</dd></div>
      <div className="is-false"><dt>False positives</dt><dd>{formatCount(activity.falsePositives)}</dd></div>
    </dl>
    <MiniColumns daily={activity.daily} label={`Alerts created per day, ${periodLabel(period)}`} />
    {!compact && <p className="dash-note">{activity.closed
      ? `${formatPercent(activity.confirmationRate)} of the ${formatCount(activity.closed)} cases closed in this period confirmed an issue.`
      : 'No cases were closed in this period.'} A false positive is a case closed after review without a confirmed issue.</p>}
  </div>;
}

export function CategoryInsights({ model, selected, onSelect, assigned, compact = false }) {
  if (compact && model.mode !== 'ranked') return null;
  if (model.mode === 'empty') return <DashboardEmpty title={assigned ? 'No assigned transactions to group.' : 'No transactions to group yet.'} />;
  if (model.mode === 'single') {
    const item = model.primary;
    return <div className="category-single">
      <p><strong>{formatCount(item.transactions)}</strong> {item.transactions === 1 ? 'transaction is' : 'transactions are'} {item.key === 'null' ? 'not categorized' : <>in <b>{item.name}</b></>}{model.items.length > 1 ? `, ${formatPercent(item.share)} of the total` : ''}.</p>
      <p className="dash-note">{formatCount(item.highRiskTransactions)} of them {item.highRiskTransactions === 1 ? 'is' : 'are'} high risk. Category breakdowns appear when transactions carry more than one category.</p>
    </div>;
  }
  return <>
    <ol className="category-ranking">
      {model.items.map((item) => <li key={item.key}>
        <button type="button" className="category-row" aria-pressed={selected === item.key} onClick={() => onSelect(selected === item.key ? '' : item.key)}
          aria-label={`${item.name}: ${formatCount(item.transactions)} transactions, ${formatCount(item.highRiskTransactions)} high risk. ${selected === item.key ? 'Clear' : 'Show'} recent transactions in this category.`}>
          <span className="category-name">{item.name}</span>
          <span className="category-count">{formatCount(item.transactions)}</span>
          <span className="category-bar" aria-hidden="true"><span style={{ width: `${item.relative * 100}%` }} /></span>
          <span className={`category-high${item.highRiskTransactions ? ' has-high' : ''}`}>{formatCount(item.highRiskTransactions)} high risk</span>
        </button>
      </li>)}
    </ol>
    {(model.more > 0 || (model.uncategorizedShare ?? 0) >= 50) && <p className="dash-note">
      {model.more > 0 ? `${formatCount(model.more)} smaller ${model.more === 1 ? 'category' : 'categories'} not shown. ` : ''}
      {(model.uncategorizedShare ?? 0) >= 50 ? `${formatPercent(model.uncategorizedShare)} of transactions have no category.` : ''}
    </p>}
  </>;
}

export function AttentionPanel({ attention, alerts, arrivedIds, assigned, compact = false }) {
  if (!attention) return <DashboardEmpty title="Alert counts are unavailable." />;
  const parts = [['high', 'High', attention.high], ['medium', 'Medium', attention.medium], ['other', 'Other', attention.other]]
    .filter(([, , value]) => value !== null && (value > 0));
  const recent = alerts.filter((alert) => alert.status === 'Active').slice(0, 2);
  return <div className="attention">
    <div className="attention-total">
      <strong>{formatCount(attention.active)}</strong>
      <span>{attention.active === 1 ? 'active alert' : 'active alerts'}{assigned ? ' in your queue' : ''}</span>
    </div>
    {attention.high !== null && (compact || attention.active > 0) && <>
      <div className="attention-bar" aria-hidden="true">{parts.map(([key, , value]) => <span key={key} className={`is-${key}`} style={{ width: `${(value / attention.active) * 100}%` }} />)}</div>
      <ul className="attention-split">
        <li className="is-high"><span>High risk</span><strong>{formatCount(attention.high)}</strong></li>
        <li className="is-medium"><span>Medium risk</span><strong>{formatCount(attention.medium)}</strong></li>
        {attention.other > 0 && <li><span>Other</span><strong>{formatCount(attention.other)}</strong></li>}
      </ul>
    </>}
    {attention.active === 0 && <p className="dash-note">{compact ? 'No active alerts' : 'No active alerts. New alerts appear here as they are raised.'}</p>}
    {recent.length > 0 && <div className="attention-recent"><h3>Newest</h3><AlertsList alerts={recent} variant="dashboard" arrivedIds={arrivedIds} /></div>}
  </div>;
}

export function WorkShortcuts({ attention }) {
  const links = [
    { to: '/alerts', icon: AlertIcon, title: 'Alerts', text: attention ? `${formatCount(attention.active)} active in your queue` : 'Review assigned alerts' },
    { to: '/cases', icon: FolderIcon, title: 'Cases', text: 'Investigations assigned to you' },
    { to: '/transactions', icon: ListIcon, title: 'Transactions', text: 'Your assigned transactions' },
  ];
  return <ul className="work-shortcuts">{links.map(({ to, icon: Icon, title, text }) => <li key={to}>
    <Link to={to}><span className="work-icon" aria-hidden="true"><Icon width={17} height={17} /></span><span><strong>{title}</strong><small>{text}</small></span><ArrowRightIcon className="work-arrow" width={15} height={15} aria-hidden="true" /></Link>
  </li>)}</ul>;
}
