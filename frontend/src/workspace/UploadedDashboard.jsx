import { useContext, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import useAuthorization from '../auth/useAuthorization.js';
import AppContext from '../context/contextStore';
import { apiClient } from '../services/apiClient.js';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import {
  DashboardCard, DashboardEmpty, RefreshNotice, RiskDistribution, SectionError, SectionSkeleton,
} from '../dashboard/DashboardSections.jsx';
import { coverageModel, formatCount } from '../dashboard/dashboardModels.js';
import WorkProgressCard from '../dashboard/WorkProgressCard.jsx';
import SummaryCards from '../components/SummaryCards.jsx';
import { PageHeader } from '../components/ui/Layout.jsx';
import { TransactionsTableView } from '../components/TransactionsTable.jsx';
import { ArrowRightIcon, RefreshIcon } from '../components/icons.jsx';
import { formatMoney } from '../reports/reportModels.js';
import { transactionReference } from '../utils/presentation.js';
import SourceIndicator from './SourceIndicator.jsx';
import { adaptFeedPage, adaptFeedTransaction, UPLOADED_DETAIL_LIMIT, uploadedRiskModel, uploadedSummaryModel } from './uploadedModels.js';
import '../dashboard/dashboard.css';
import './workspace.css';

const MANAGERS = Object.freeze(['ADMIN', 'SUPERVISOR']);
const PAGE = 100;

function ViewLink({ to, children }) {
  return <Link className="text-link" to={to}>{children}<ArrowRightIcon aria-hidden="true" /></Link>;
}

// Every saved record of a file up to UPLOADED_DETAIL_LIMIT rows, read through
// the same authorized list endpoint the Transactions page uses.
async function loadRecords(sourceId, signal) {
  const first = await apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page: 1, page_size: PAGE }, signal });
  const total = Number.isSafeInteger(first?.total) ? first.total : 0;
  const items = Array.isArray(first?.items) ? [...first.items] : [];
  if (total > UPLOADED_DETAIL_LIMIT) return { total, rows: items, complete: false };
  const pages = Math.ceil(total / PAGE);
  for (let page = 2; page <= pages; page += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) }, (_, offset) =>
      apiClient.get('/feed-review/transactions', { query: { source_id: sourceId, page: page + offset, page_size: PAGE }, signal })));
    for (const response of batch) items.push(...(Array.isArray(response?.items) ? response.items : []));
  }
  // A record shifting between pages while the file is still processing is counted once.
  const seen = new Set();
  return { total, complete: true, rows: items.filter((row) => row && typeof row.id === 'string' && !seen.has(row.id) && seen.add(row.id)) };
}

// Same structure as the connected Dashboard: KPIs, the combined Risk
// distribution card, the role-aware progress card, needs attention and recent
// transactions. Values come from the uploaded file's authoritative results.
export default function UploadedDashboard({ sourceId }) {
  const { effectiveRole } = useAuthorization();
  const navigate = useNavigate();
  const { dataRevision = 0 } = useContext(AppContext) ?? {};
  const manager = MANAGERS.includes(effectiveRole);
  const summary = useAuthoritativeResource(({ signal }) => apiClient.get('/feed-review/summary', { query: { source_id: sourceId }, signal }),
    { requestKey: sourceId, refreshKey: dataRevision, enabled: manager, errorMessage: 'The uploaded data summary could not be loaded.' });
  const records = useAuthoritativeResource(({ signal }) => loadRecords(sourceId, signal),
    { requestKey: sourceId, refreshKey: dataRevision, errorMessage: 'Uploaded transactions could not be loaded.' });
  const review = useAuthoritativeResource(({ signal }) => apiClient.get('/feed-review/exceptions', { query: { source_id: sourceId, page: 1, page_size: 3 }, signal }),
    { requestKey: sourceId, refreshKey: dataRevision, errorMessage: 'Review items could not be loaded.' });

  const model = useMemo(() => (summary.data ? uploadedSummaryModel(summary.data) : null), [summary.data]);
  const detail = useMemo(() => (records.data?.complete && records.data.rows ? uploadedRiskModel(records.data.rows) : null), [records.data]);
  const recent = useMemo(() => adaptFeedPage({ items: (records.data?.rows ?? []).slice(0, 6) }).items, [records.data]);
  const reviewItems = useMemo(() => (Array.isArray(review.data?.items) ? review.data.items.map(adaptFeedTransaction).filter(Boolean) : []), [review.data]);
  const reviewTotal = Number.isSafeInteger(review.data?.total) ? review.data.total : null;

  const total = model?.total ?? records.data?.total ?? null;
  const loading = total === null && (records.status !== 'error');
  // Large files: the server's saved risk counts replace per-record aggregation.
  const serverRisk = !detail && model?.risk && model.risk.scored > 0 ? model.risk : null;
  const riskCounts = detail ? detail.riskCounts : serverRisk ? serverRisk.counts : null;
  const kpiSummary = total === null ? null : {
    totalTransactions: total,
    transactionsEvaluated: serverRisk ? model.scored : model?.completed ?? (detail ? detail.total - detail.coverage.notEvaluated : null),
    highRiskTransactions: riskCounts?.high ?? null,
    activeAlerts: model?.attention ?? reviewTotal,
  };
  const coverage = coverageModel(detail?.coverage ?? null);
  const refresh = () => { records.retry(); review.retry(); if (manager) summary.retry(); };

  const header = <PageHeader eyebrow={manager ? 'Continuous audit overview' : 'Assigned audit overview'} title="Dashboard"
    actions={<button type="button" className="btn btn-secondary" onClick={refresh} aria-label="Refresh dashboard"><RefreshIcon width={15} height={15} aria-hidden="true" />Refresh</button>}>
    <SourceIndicator />
  </PageHeader>;

  const distribution = <DashboardCard id="risk-distribution-heading" className="area-dist" title="Risk distribution" refreshing={records.refreshing}>
    {records.data === null
      ? (records.status === 'error' ? <SectionError title="Risk distribution unavailable" error={records.error} onRetry={records.retry} /> : <SectionSkeleton label="Loading risk distribution…" />)
      : detail ? <RiskDistribution riskCounts={detail.riskCounts} summary={null} average={detail.average} coverage={coverage} assigned={!manager} />
        : serverRisk ? <RiskDistribution riskCounts={serverRisk.counts} summary={null} average={serverRisk.average} coverage={null} assigned={!manager} />
        : <><DashboardEmpty title={`${formatCount(records.data.total)} transactions in this file`}>Risk levels for each record are shown on Transactions.</DashboardEmpty>
          {coverage && <RiskDistribution riskCounts={{ low: 0, medium: 0, high: 0 }} summary={null} average={null} coverage={coverage} assigned={!manager} />}</>}
  </DashboardCard>;

  const attention = <DashboardCard id="recent-alerts-heading" className="area-attention" title="Needs attention" refreshing={review.refreshing}
    actions={<ViewLink to="/alerts">Needs review</ViewLink>}>
    {review.data === null
      ? (review.status === 'error' ? <SectionError title="Review items unavailable" error={review.error} onRetry={review.retry} /> : <SectionSkeleton label="Loading review items…" variant="rows" />)
      : <div className="attention">
        <div className="attention-total"><strong>{formatCount(kpiSummary?.activeAlerts ?? reviewTotal)}</strong>
          <span>{(kpiSummary?.activeAlerts ?? reviewTotal) === 1 ? 'record needs review' : 'records need review'}</span></div>
        {reviewItems.length > 0 ? <div className="attention-recent"><h3>Newest</h3>
          <ul className="uploaded-review-list">{reviewItems.map((item) => <li key={item.id}>
            <Link to="/alerts" className="uploaded-review-item">
              <span className="cell-primary">{transactionReference(item.reference)}</span>
              <span className="muted">{item.vendor ?? 'Supplier not provided'}{item.amount !== null ? ` · ${formatMoney(item.amount, item.currency ?? '')}` : ''}</span>
              <span className={`badge badge-${item.riskLevel ? item.riskLevel.split(' ')[0].toLowerCase() : 'neutral'}`}>{item.riskLevel ?? (item.failedRules.length ? `${item.failedRules.length} control${item.failedRules.length === 1 ? '' : 's'} failed` : 'Review')}</span>
            </Link></li>)}</ul></div>
          : <p className="dash-note">No records need review.</p>}
        <RefreshNotice error={review.refreshError} onRetry={review.retry} />
      </div>}
  </DashboardCard>;

  const recentCard = <DashboardCard id="recent-transactions-heading" className="area-recent dash-card-flush" title={manager ? 'Recent transactions' : 'Recent assigned transactions'}
    refreshing={records.refreshing} actions={<ViewLink to="/transactions">View transactions</ViewLink>}>
    {records.data === null ? <SectionSkeleton label="Loading recent transactions…" variant="rows" />
      : recent.length ? <TransactionsTableView transactions={recent} onOpenTransaction={() => navigate('/transactions')} />
        : <DashboardEmpty title="No transactions in this file yet." />}
  </DashboardCard>;

  return <div className={`page dashboard-page dashboard-compact uploaded-dashboard${manager ? '' : ' is-assigned'}`}>
    {header}
    {summary.data === null && summary.status === 'error' && records.data === null
      ? <div className="dash-card"><SectionError title="Uploaded data unavailable" error={summary.error} onRetry={refresh} /></div>
      : <SummaryCards assigned={!manager} summary={kpiSummary} riskCounts={riskCounts} loading={loading}
        labels={{ alerts: 'Needs review', alertsHint: 'Flagged records awaiting review', evaluated: serverRisk ? 'Fully evaluated' : 'Processed',
          evaluatedHint: serverRisk ? `${model.scoredPercent}% with all five controls and AI · ${formatCount(model.completed)} processed`
            : model?.processedPercent != null ? `${model.processedPercent}% processed` : 'Saved processing results',
          highHint: !detail && !serverRisk && records.data ? 'See Transactions for saved risk results' : undefined }} />}
    <RefreshNotice error={summary.refreshError || records.refreshError} onRetry={refresh} />
    <div className={`dash-grid is-compact${manager ? '' : ' is-assigned'}`}>
      {distribution}
      <WorkProgressCard role={effectiveRole} refreshKey={dataRevision} />
      {attention}
      {recentCard}
    </div>
  </div>;
}
