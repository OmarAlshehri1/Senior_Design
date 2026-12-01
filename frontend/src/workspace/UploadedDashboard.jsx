import { useContext, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import AppContext from '../context/contextStore';
import { apiClient } from '../services/apiClient.js';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import { DashboardCard, DashboardEmpty, RefreshNotice, SectionError, SectionSkeleton } from '../dashboard/DashboardSections.jsx';
import { formatCount, formatPercent } from '../dashboard/dashboardModels.js';
import { PageHeader } from '../components/ui/Layout.jsx';
import { TransactionsTableView } from '../components/TransactionsTable.jsx';
import { ArrowRightIcon, RefreshIcon } from '../components/icons.jsx';
import { formatMoney } from '../reports/reportModels.js';
import SourceIndicator from './SourceIndicator.jsx';
import { adaptFeedPage, share, uploadedSummaryModel } from './uploadedModels.js';
import '../dashboard/dashboard.css';
import './workspace.css';

const MANAGERS = Object.freeze(['ADMIN', 'SUPERVISOR']);

function StackBar({ parts, label }) {
  return <div className="stack-bar" role="img" aria-label={`${label}: ${parts.map((part) => `${part.label} ${formatCount(part.value)} (${formatPercent(part.percent)})`).join('; ')}`}>
    {parts.map((part) => part.value > 0 ? <span key={part.key} className={`is-${part.key}`} style={{ width: `${part.percent}%` }} /> : null)}
  </div>;
}

function StackLegend({ parts }) {
  return <ul className="stack-legend">{parts.map((part) => <li key={part.key} className={`is-${part.key}`}>
    <span className="coverage-swatch" aria-hidden="true" />
    <span>{part.label}</span>
    <span><strong>{formatCount(part.value)}</strong><small>{formatPercent(part.percent)}</small></span>
  </li>)}</ul>;
}

function ViewLink({ to, children }) {
  return <Link className="text-link" to={to}>{children}<ArrowRightIcon aria-hidden="true" /></Link>;
}

function Kpis({ items, secondary = [], loading = false }) {
  return <section className="kpi-section" aria-label="Audit overview" aria-busy={loading || undefined}>
    <dl className="kpi-grid">{items.map((item) => <div key={item.key} className={`kpi-card tone-${item.tone}`}>
      <dt>{item.label}</dt>
      <dd><span className="kpi-value">{loading ? <span className="skeleton skeleton-value" aria-hidden="true" /> : item.value}</span>
        {!loading && item.hint && <span className="kpi-hint">{item.hint}</span>}
        {!loading && item.meter != null && <span className={`kpi-meter tone-${item.tone}`} aria-hidden="true"><span style={{ width: `${Math.min(100, item.meter)}%` }} /></span>}</dd>
    </div>)}</dl>
    {!loading && secondary.length > 0 && <dl className="kpi-secondary">{secondary.map((item) => <div key={item.key} className={`kpi-mini tone-${item.tone}`}>
      <dt>{item.label}</dt><dd><span className="kpi-mini-value">{item.value}{item.detail && <small>{item.detail}</small>}</span></dd>
    </div>)}</dl>}
  </section>;
}

// Recent records of the active file, in the shared transactions table.
function RecentUploaded({ sourceId, refreshKey }) {
  const navigate = useNavigate();
  const recent = useAuthoritativeResource(async ({ signal }) => adaptFeedPage(await apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page: 1, page_size: 6 }, signal })),
    { requestKey: sourceId, refreshKey, errorMessage: 'Recent transactions could not be loaded.' });
  return <DashboardCard id="uploaded-recent-heading" className="area-recent dash-card-flush" title="Recent transactions" refreshing={recent.refreshing}
    actions={<ViewLink to="/transactions">View transactions</ViewLink>}>
    {recent.data === null ? (recent.status === 'error' ? <SectionError title="Recent transactions unavailable" error={recent.error} onRetry={recent.retry} /> : <SectionSkeleton label="Loading recent transactions…" variant="rows" />)
      : recent.data.items.length ? <TransactionsTableView transactions={recent.data.items} onOpenTransaction={() => navigate('/transactions')} />
        : <DashboardEmpty title="No transactions in this file yet." />}
  </DashboardCard>;
}

// Dashboard for the active uploaded file. Same page structure, KPI cards and
// card system as the connected Dashboard; every number comes from the
// authoritative Feed summary (Admin/Supervisor) or Feed list totals (Auditor).
export default function UploadedDashboard({ sourceId }) {
  const { effectiveRole } = useAuthorization();
  const { dataRevision = 0 } = useContext(AppContext) ?? {};
  const manager = MANAGERS.includes(effectiveRole);
  const summary = useAuthoritativeResource(({ signal }) => apiClient.get('/feed-review/summary', { query: { source_id: sourceId }, signal }),
    { requestKey: sourceId, refreshKey: dataRevision, enabled: manager, errorMessage: 'The uploaded data summary could not be loaded.' });
  const totals = useAuthoritativeResource(async ({ signal }) => {
    const [records, exceptions] = await Promise.all([
      apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page: 1, page_size: 1 }, signal }),
      apiClient.get('/feed-review/exceptions', { query: { source_id: sourceId, page: 1, page_size: 1 }, signal }),
    ]);
    return { records: records?.total, exceptions: exceptions?.total };
  }, { requestKey: sourceId, refreshKey: dataRevision, enabled: !manager, errorMessage: 'Uploaded record totals could not be loaded.' });
  const model = useMemo(() => (summary.data ? uploadedSummaryModel(summary.data) : null), [summary.data]);
  const refresh = () => (manager ? summary.retry() : totals.retry());

  const header = <PageHeader eyebrow={manager ? 'Continuous audit overview' : 'Assigned audit overview'} title="Dashboard"
    actions={<button type="button" className="btn btn-secondary" onClick={refresh} aria-label="Refresh dashboard"><RefreshIcon width={15} height={15} aria-hidden="true" />Refresh</button>}>
    <SourceIndicator />
  </PageHeader>;

  if (!manager) {
    const data = totals.data;
    return <div className="page dashboard-page dashboard-compact uploaded-dashboard is-assigned">
      {header}
      {data === null && totals.status === 'error' ? <div className="dash-card"><SectionError title="Uploaded data unavailable" error={totals.error} onRetry={totals.retry} /></div>
        : <Kpis loading={data === null} items={[
          { key: 'records', label: 'Assigned transactions', value: formatCount(data?.records), tone: 'primary' },
          { key: 'review', label: 'Needs review', value: formatCount(data?.exceptions), tone: 'medium', hint: 'Flagged records in your scope' },
        ]} />}
      <div className="dash-grid is-compact is-assigned"><RecentUploaded sourceId={sourceId} refreshKey={dataRevision} /></div>
      <RefreshNotice error={totals.refreshError} onRetry={totals.retry} />
    </div>;
  }

  if (summary.data === null) return <div className="page dashboard-page dashboard-compact uploaded-dashboard">{header}
    {summary.status === 'error' ? <div className="dash-card"><SectionError title="Uploaded data summary unavailable" error={summary.error} onRetry={summary.retry} /></div>
      : <><Kpis loading items={[{ key: 'a', label: 'Transactions', tone: 'primary' }, { key: 'b', label: 'Evaluated', tone: 'low' }, { key: 'c', label: 'Flagged by rules', tone: 'high' }, { key: 'd', label: 'Needs review', tone: 'medium' }]} />
        <SectionSkeleton label="Loading uploaded data summary…" /></>}</div>;

  if (!model) return <div className="page dashboard-page dashboard-compact uploaded-dashboard">{header}<DashboardEmpty title="This summary returned no counts." /></div>;
  const flaggedShare = share(model.failed, model.completed);
  const kpis = [
    { key: 'total', label: 'Transactions', value: formatCount(model.total), tone: 'primary', hint: model.processedPercent !== null ? `${formatPercent(model.processedPercent)} processed` : null },
    { key: 'scored', label: 'Evaluated', value: formatCount(model.scored), tone: 'low', hint: model.scoredPercent !== null ? `${formatPercent(model.scoredPercent)} with combined risk` : 'Not scored yet', meter: model.scoredPercent },
    { key: 'flagged', label: 'Flagged by rules', value: formatCount(model.failed), tone: 'high', hint: flaggedShare !== null ? `${formatPercent(flaggedShare)} of processed` : null, meter: flaggedShare },
    { key: 'review', label: 'Needs review', value: formatCount(model.attention), tone: 'medium', hint: 'Open and in review' },
  ];
  const reviewParts = model.review;
  const secondary = [
    { key: 'pending', label: 'Still processing', value: formatCount(model.processing.find((part) => part.key === 'pending')?.value ?? 0), tone: 'neutral' },
    { key: 'review', label: 'In review', value: formatCount(reviewParts.find((part) => part.key === 'review')?.value ?? 0), tone: 'medium' },
    { key: 'closed', label: 'Review closed', value: formatCount(reviewParts.find((part) => part.key === 'closed')?.value ?? 0), tone: 'low' },
  ];

  return <div className="page dashboard-page dashboard-compact uploaded-dashboard">
    {header}
    <Kpis items={kpis} secondary={secondary} />
    <RefreshNotice error={summary.refreshError} onRetry={summary.retry} />
    <div className="dash-grid is-compact">
      <DashboardCard id="uploaded-review" className="area-dist" title="Review status" refreshing={summary.refreshing}
        actions={<ViewLink to="/alerts">Needs review</ViewLink>}>
        {model.failed > 0 ? <><p className="uploaded-headline"><strong>{formatCount(model.attention)}</strong>of {formatCount(model.failed)} flagged need review</p>
          <StackBar parts={reviewParts} label="Review status" /><StackLegend parts={reviewParts} /></>
          : <DashboardEmpty title="No records were flagged by the controls." />}
      </DashboardCard>
      <DashboardCard id="uploaded-rules" className="area-bands" title="Control outcomes" refreshing={summary.refreshing}
        description="Results of the five accounting controls for this file">
        {!model.rules.some((rule) => rule.evaluated > 0) ? <DashboardEmpty title="No control results yet." />
          : <><ul className="rule-outcomes">{model.rules.map((rule) => <li key={rule.key}>
            <span className="rule-outcome-name">{rule.name}
              <small className="rule-outcome-count">{formatCount(rule.failed)} failed · {formatCount(rule.passed)} passed{rule.skipped ? ` · ${formatCount(rule.skipped)} not evaluated` : ''}</small></span>
            <StackBar parts={rule.segments} label={rule.name} />
          </li>)}</ul>
          <ul className="stack-legend is-inline" aria-hidden="true">
            {[['done', 'Passed'], ['failed', 'Failed'], ['unscored', 'Not evaluated']].map(([key, text]) => <li key={key} className={`is-${key}`}><span className="coverage-swatch" />{text}</li>)}
          </ul></>}
      </DashboardCard>
      <DashboardCard id="uploaded-evaluation" className="area-attention" title="Evaluation coverage" refreshing={summary.refreshing}>
        <p className="uploaded-headline"><strong>{formatPercent(model.scoredPercent)}</strong>with combined risk</p>
        <StackBar parts={model.evaluation} label="Evaluation coverage" />
        <StackLegend parts={model.evaluation} />
      </DashboardCard>
      <RecentUploaded sourceId={sourceId} refreshKey={dataRevision} />
      {model.departments.length > 1 && <DashboardCard id="uploaded-departments" className="area-activity" title="Departments and categories" refreshing={summary.refreshing}>
        <ul className="bar-list">{model.departments.map((item) => {
          const width = share(item.transactions, model.departments[0].transactions) ?? 0;
          const flagged = share(item.flagged, item.transactions) ?? 0;
          return <li key={item.name}>
            <span className="bar-name" title={item.name}>{item.name}</span>
            <span className="bar-track" aria-hidden="true"><span className={flagged ? 'has-flagged' : undefined} style={{ width: `${width}%`, '--flagged': `${flagged}%` }} /></span>
            <span className="bar-value">{formatCount(item.transactions)}{item.flagged ? ` · ${formatCount(item.flagged)} flagged` : ''}</span>
          </li>;
        })}</ul>
      </DashboardCard>}
      {model.currencies.length > 1 && <DashboardCard id="uploaded-currencies" className="area-categories" title="Amounts by currency" refreshing={summary.refreshing}>
        <ul className="bar-list">{model.currencies.map((item) => <li key={item.currency}><span className="bar-name">{item.currency}</span>
          <span className="bar-value">{formatCount(item.transactions)} · {item.recorded != null ? formatMoney(item.recorded, item.currency === 'Unspecified' ? '' : item.currency) : 'Unavailable'}</span></li>)}</ul>
      </DashboardCard>}
    </div>
  </div>;
}
