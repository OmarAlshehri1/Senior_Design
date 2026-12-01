import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import { apiClient } from '../services/apiClient.js';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import { DashboardCard, DashboardEmpty, RefreshNotice, SectionError, SectionSkeleton } from '../dashboard/DashboardSections.jsx';
import { formatCount, formatPercent } from '../dashboard/dashboardModels.js';
import { PageHeader } from '../components/ui/Layout.jsx';
import DateTime from '../components/DateTime.jsx';
import { ArrowRightIcon, FolderIcon, RefreshIcon } from '../components/icons.jsx';
import { formatMoney } from '../reports/reportModels.js';
import { useWorkspace } from './WorkspaceProvider.jsx';
import { sourceLabel } from './workspace.js';
import { share, uploadedSummaryModel } from './uploadedModels.js';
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

// Dashboard for one uploaded source. Uses only the authoritative Feed summary
// (Admin/Supervisor) or Feed list totals (Auditor). Connected Dashboard numbers
// are never shown here.
export default function UploadedDashboard({ sourceId }) {
  const { effectiveRole } = useAuthorization();
  const { source } = useWorkspace();
  const manager = MANAGERS.includes(effectiveRole);
  const summary = useAuthoritativeResource(({ signal }) => apiClient.get('/feed-review/summary', { query: { source_id: sourceId }, signal }),
    { requestKey: sourceId, enabled: manager, errorMessage: 'The uploaded data summary could not be loaded.' });
  const totals = useAuthoritativeResource(async ({ signal }) => {
    const [records, exceptions] = await Promise.all([
      apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page: 1, page_size: 1 }, signal }),
      apiClient.get('/feed-review/exceptions', { query: { source_id: sourceId, page: 1, page_size: 1 }, signal }),
    ]);
    return { records: records?.total, exceptions: exceptions?.total };
  }, { requestKey: sourceId, enabled: !manager, errorMessage: 'Uploaded record totals could not be loaded.' });
  const model = useMemo(() => (summary.data ? uploadedSummaryModel(summary.data) : null), [summary.data]);
  const label = sourceLabel(source ?? { id: sourceId });
  const refresh = () => (manager ? summary.retry() : totals.retry());

  const header = <PageHeader eyebrow="Uploaded data" title="Dashboard"

    actions={<>
      <button type="button" className="btn btn-secondary" onClick={refresh} aria-label="Refresh uploaded data dashboard"><RefreshIcon width={15} height={15} aria-hidden="true" />Refresh</button>
      {/* Return to Connected Data lives in the workspace bar on every page. */}
    </>}>
    <p className="dash-context"><span className="uploaded-source-badge"><FolderIcon width={13} height={13} aria-hidden="true" />{label}</span>
      {summary.data?.as_of && <span>As of <DateTime value={summary.data.as_of} timeOnly showZone /></span>}</p>
  </PageHeader>;

  if (!manager) {
    const data = totals.data;
    return <div className="page dashboard-page dashboard-compact uploaded-dashboard">
      {header}
      {totals.data === null && totals.status === 'error' ? <div className="dash-card"><SectionError title="Uploaded data unavailable" error={totals.error} onRetry={totals.retry} /></div>
        : <section className="kpi-section" aria-label="Uploaded data overview" aria-busy={data === null || undefined}><dl className="kpi-grid">
          <div className="kpi-card tone-primary"><dt>Assigned uploaded records</dt><dd><span className="kpi-value">{data ? formatCount(data.records) : <span className="skeleton skeleton-value" aria-hidden="true" />}</span></dd></div>
          <div className="kpi-card tone-medium"><dt>Needs review</dt><dd><span className="kpi-value">{data ? formatCount(data.exceptions) : <span className="skeleton skeleton-value" aria-hidden="true" />}</span></dd></div>
        </dl></section>}
      <nav className="uploaded-actions" aria-label="Assigned uploaded work"><Link className="btn btn-secondary" to="/transactions">Transactions</Link><Link className="btn btn-secondary" to="/alerts">Exceptions</Link></nav>
      <RefreshNotice error={totals.refreshError} onRetry={totals.retry} />
    </div>;
  }

  if (summary.data === null) return <div className="page dashboard-page dashboard-compact uploaded-dashboard">{header}
    {summary.status === 'error' ? <div className="dash-card"><SectionError title="Uploaded data summary unavailable" error={summary.error} onRetry={summary.retry} /></div>
      : <SectionSkeleton label="Loading uploaded data summary…" />}</div>;

  if (!model) return <div className="page dashboard-page dashboard-compact uploaded-dashboard">{header}<DashboardEmpty title="This summary returned no counts." /></div>;
  const kpis = [
    { key: 'total', label: 'Uploaded transactions', value: formatCount(model.total), tone: 'primary', hint: null },
    { key: 'processed', label: 'Processed', value: formatCount(model.completed), tone: 'low', hint: model.processedPercent !== null ? `${formatPercent(model.processedPercent)} processed` : 'None uploaded', meter: model.processedPercent },
    { key: 'scored', label: 'Combined risk scored', value: formatCount(model.scored), tone: 'primary', hint: model.scoredPercent !== null ? `${formatPercent(model.scoredPercent)} scored` : 'Not scored yet', meter: model.scoredPercent },
    { key: 'exceptions', label: 'Needs review', value: formatCount(model.attention), tone: 'medium', hint: `${formatCount(model.failed)} flagged by rules in total` },
  ];

  return <div className="page dashboard-page dashboard-compact uploaded-dashboard">
    {header}
    <section className="kpi-section" aria-label="Uploaded data overview" aria-busy={summary.refreshing || undefined}>
      <dl className="kpi-grid">{kpis.map((item) => <div key={item.key} className={`kpi-card tone-${item.tone}`}>
        <dt>{item.label}</dt>
        <dd><span className="kpi-value">{item.value}</span>{item.hint && <span className="kpi-hint">{item.hint}</span>}
          {item.meter != null && <span className={`kpi-meter tone-${item.tone}`} aria-hidden="true"><span style={{ width: `${Math.min(100, item.meter)}%` }} /></span>}</dd>
      </div>)}</dl>
    </section>
    <RefreshNotice error={summary.refreshError} onRetry={summary.retry} />
    <div className="uploaded-grid">
      <DashboardCard id="uploaded-processing" className="area-processing" title="Processing status" refreshing={summary.refreshing}>
        <p className="uploaded-headline"><strong>{formatPercent(model.processedPercent)}</strong>processed</p>
        <StackBar parts={model.processing} label="Processing status" />
        <StackLegend parts={model.processing} />
      </DashboardCard>
      <DashboardCard id="uploaded-evaluation" className="area-evaluation" title="Evaluation and risk coverage" refreshing={summary.refreshing}>
        <p className="uploaded-headline"><strong>{formatPercent(model.scoredPercent)}</strong>risk scored</p>
        <StackBar parts={model.evaluation} label="Evaluation coverage" />
        <StackLegend parts={model.evaluation} />
      </DashboardCard>
      <DashboardCard id="uploaded-rules" className="area-rules" title="Control outcomes" refreshing={summary.refreshing}
        actions={<ViewLink to="/reports">Feed report</ViewLink>}>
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
      {model.failed > 0 && <DashboardCard id="uploaded-review" className="area-review" title="Exceptions and review" refreshing={summary.refreshing}
        actions={<ViewLink to="/alerts">Open exceptions</ViewLink>}>
        <p className="uploaded-headline"><strong>{formatCount(model.attention)}</strong>need review of {formatCount(model.failed)} flagged</p>
        <StackBar parts={model.review} label="Exception review state" /><StackLegend parts={model.review} />
      </DashboardCard>}
      {model.departments.length > 1 && <DashboardCard id="uploaded-departments" className="area-departments" title="Departments and categories" refreshing={summary.refreshing}>
          <ul className="bar-list">{model.departments.map((item) => {
            const width = share(item.transactions, model.departments[0].transactions) ?? 0;
            const flagged = share(item.flagged, item.transactions) ?? 0;
            return <li key={item.name}>
              <span className="bar-name" title={item.name}>{item.name}</span>
              <span className="bar-track" aria-hidden="true"><span className={flagged ? 'has-flagged' : undefined} style={{ width: `${width}%`, '--flagged': `${flagged}%` }} /></span>
              <span className="bar-value">{formatCount(item.transactions)}{item.flagged ? ` · ${formatCount(item.flagged)} flagged` : ''}</span>
            </li>;
          })}</ul>
          {(model.departmentsMore > 0 || model.departmentsTruncated) && <p className="dash-note">Showing the 8 largest groups. The Feed report lists {model.departmentsTruncated ? 'the largest 100 groups' : 'every group'}.</p>}
      </DashboardCard>}
      <DashboardCard id="uploaded-currencies" className="area-currencies" title="Currencies" refreshing={summary.refreshing}>
        {model.currencies.length === 0 ? <DashboardEmpty title="No amounts recorded." />
          : <div className="table-wrap"><table className="data-table"><thead><tr><th>Currency</th><th className="numeric">Rows</th><th className="numeric">Recorded total</th></tr></thead>
            <tbody>{model.currencies.map((item) => <tr key={item.currency}><td data-label="Currency">{item.currency}</td><td data-label="Rows" className="numeric">{formatCount(item.transactions)}</td>
              <td data-label="Recorded total" className="numeric">{item.recorded != null ? formatMoney(item.recorded, item.currency === 'Unspecified' ? '' : item.currency) : 'Unavailable'}</td></tr>)}</tbody></table></div>}
      </DashboardCard>
    </div>
  </div>;
}
