import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import useApp from '../context/useApp';
import SummaryCards from '../components/SummaryCards';
import DonutChart from '../components/DonutChart';
import RecentTransactionsTable from '../components/RecentTransactionsTable';
import AlertsList from '../components/AlertsList';
import RecentCollectionState from '../components/RecentCollectionState.jsx';
import { sortNewestFirst } from '../utils/transactions';
import RoleWorkspace from '../components/RoleWorkspace';
import useAuthorization from '../auth/useAuthorization.js';
import { dashboardService, dashboardCategoryFilter } from '../services/dashboardService.js';
import { transactionsService } from '../services/transactionsService.js';
import AuditAnalytics from '../components/AuditAnalytics.jsx';
import { PRESENTATION_FEATURES } from '../config/presentation.js';
import { Badge, PageHeader, Panel } from '../components/ui/Layout.jsx';
import { SelectField } from '../components/ui/Filters.jsx';
import { EmptyState, ErrorState, LoadingState } from '../components/RequestStateView.jsx';
import LiveTransactionDialog from '../components/LiveTransactionDialog.jsx';
import { canRunLiveTransaction } from '../services/liveTransaction.js';
import { ArrowRightIcon } from '../components/icons.jsx';
import useArrivalHighlight from '../hooks/useArrivalHighlight.js';

export default function Dashboard() {
  const { effectiveRole } = useAuthorization();
  const assigned = effectiveRole === 'AUDITOR';
  const [authoritative, setAuthoritative] = useState(null);
  const [summaryError, setSummaryError] = useState(null);
  const [category, setCategory] = useState('');
  const [categoryTotals, setCategoryTotals] = useState(null);
  const [categoryError, setCategoryError] = useState('');
  const [recentTransactions, setRecentTransactions] = useState([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState('');
  const [summaryRequest, setSummaryRequest] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();
  const [liveOpen, setLiveOpen] = useState(false);
  useEffect(() => {
    if (!location.state?.openLiveTransaction) return;
    if (canRunLiveTransaction(effectiveRole)) setLiveOpen(true);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate, effectiveRole]);
  const { dataRevision = 0, liveRevision = 0, refreshApplicationData } = useApp();
  const summaryLiveRevision = useRef(liveRevision);
  useEffect(() => {
    let active = true;
    // A live alert invalidation refreshes the counts in place; explicit
    // refreshes keep the existing reset-and-load behavior.
    const liveOnly = summaryLiveRevision.current !== liveRevision;
    summaryLiveRevision.current = liveRevision;
    setSummaryError(null);
    if (!liveOnly) setAuthoritative(null);
    dashboardService.getSummary().then((value) => { if (active) setAuthoritative(value); }).catch((reason) => {
      if (active) setSummaryError(reason instanceof Error ? reason.message : 'Dashboard summary is unavailable.');
    });
    return () => { active = false; };
  }, [summaryRequest, dataRevision, liveRevision]);
  const {
    transactions,
    alerts,
    alertsLoading,
    alertsError,
    lastUpdated,
  } = useApp();
  useEffect(() => {
    const controller = new AbortController();
    setCategoryError('');
    dashboardService.getCategories({ signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setCategoryTotals(value);
    }).catch((reason) => {
      if (!controller.signal.aborted) { setCategoryTotals(null); setCategoryError(reason.message); }
    });
    return () => controller.abort();
  }, [lastUpdated, effectiveRole, summaryRequest, dataRevision]);
  useEffect(() => {
    const controller = new AbortController();
    setRecentLoading(true);
    setRecentError('');
    setRecentTransactions([]);
    transactionsService.list({ signal: controller.signal, query: {
      page: 1, page_size: 6, sort_by: 'newest', ...dashboardCategoryFilter(category),
    } }).then((value) => {
      if (!controller.signal.aborted) setRecentTransactions(value.items);
    }).catch((reason) => {
      if (!controller.signal.aborted) setRecentError(reason.message);
    }).finally(() => { if (!controller.signal.aborted) setRecentLoading(false); });
    return () => controller.abort();
  }, [category, lastUpdated, effectiveRole, summaryRequest, dataRevision]);
  const currentSummary = authoritative?.summary;
  const currentCounts = authoritative?.riskCounts;
  const currentOverview = authoritative?.riskOverview;

  const categories = categoryTotals?.items ?? [];
  const recentAlerts = sortNewestFirst(alerts).slice(0, 5);
  const arrivedAlerts = useArrivalHighlight(recentAlerts.map((alert) => alert.id), { ready: !alertsLoading && !alertsError, scopeKey: 'dashboard-recent-alerts' });

  return (
    <div className="page dashboard-page">
      <PageHeader title="Dashboard" description={assigned ? "Risk across your assigned work." : "Where risk sits today and what needs attention next."} actions={<button className="btn btn-secondary" type="button" onClick={() => refreshApplicationData?.()}>Refresh dashboard</button>} />
      {assigned && currentSummary?.totalTransactions === 0 && <p role="status">No transactions currently assigned to you. Review your <Link to="/alerts">Alerts</Link> or <Link to="/cases">Cases</Link>.</p>}

      {summaryError
        ? <div className="panel"><ErrorState compact title="Overview unavailable" message={summaryError} onRetry={() => setSummaryRequest((value) => value + 1)} /></div>
        : <SummaryCards assigned={assigned} summary={currentSummary} highRiskPercentage={currentOverview?.high} loading={!currentSummary} />}

      <div className="dashboard-grid">
        <Panel id="risk-overview-heading" className="dashboard-risk" title={assigned ? "Assigned work risk" : "Risk distribution"} description={assigned ? "Latest results for your assigned transactions." : "Latest evaluation of every transaction."}>
          {currentCounts
            ? <DonutChart counts={currentCounts} percentages={currentOverview} total={currentCounts.low + currentCounts.medium + currentCounts.high} />
            : summaryError ? <EmptyState compact title="Risk distribution unavailable" /> : <LoadingState compact message="Loading risk distribution…" />}
        </Panel>

        <Panel id="recent-alerts-heading" className="dashboard-alerts" title="Recent alerts" description="Newest alerts in your scope." flush
          actions={<Link className="text-link" to="/alerts">View alerts<ArrowRightIcon aria-hidden="true" /></Link>}>
          <RecentCollectionState loading={alertsLoading} error={alertsError} empty={recentAlerts.length === 0} label="recent alerts">
            <AlertsList alerts={recentAlerts} variant="dashboard" arrivedIds={arrivedAlerts} />
          </RecentCollectionState>
        </Panel>
      </div>

      <div className="dashboard-recent-section">
        {canRunLiveTransaction(effectiveRole) && <button type="button" className="btn btn-primary" onClick={() => setLiveOpen(true)}>Run live transaction</button>}
        {canRunLiveTransaction(effectiveRole) && liveOpen && <LiveTransactionDialog onClose={() => setLiveOpen(false)} onCreated={refreshApplicationData} alerts={alerts} />}
        <Panel id="recent-transactions-heading" title={assigned ? "Recent assigned transactions" : "Recent transactions"} description={assigned ? "Latest payments linked to your assigned work." : "Latest evaluated payments."} flush
        actions={<Link className="text-link" to="/transactions">View transactions<ArrowRightIcon aria-hidden="true" /></Link>}>
        <div className="dashboard-recent-toolbar">
          <SelectField label="Transaction category" value={category} onChange={setCategory}
            options={[{ value: '', label: 'All categories' }, ...categories.map((item) => ({ value: item.key, label: item.name }))]} />
          <p>Up to six recent transactions in the selected category.</p>
        </div>
        <RecentCollectionState loading={recentLoading} error={recentError}
          empty={recentTransactions.length === 0} label={assigned ? "recent assigned transactions" : "recent transactions"} onRetry={() => setSummaryRequest((value) => value + 1)}>
          <RecentTransactionsTable transactions={recentTransactions} />
        </RecentCollectionState>
        </Panel>
      </div>

      <Panel id="category-heading" className="dashboard-category-card" title="Transactions by business category"
        description={categoryTotals ? `${categoryTotals.totalTransactions.toLocaleString('en-US')} transactions in ${assigned ? 'your assigned work' : 'your authorized view'}, grouped by recorded business activity.` : undefined}>
        {!categoryTotals && !categoryError && <LoadingState compact message="Loading category totals…" />}
        {categoryError && <ErrorState compact title="Category totals are unavailable." message={categoryError} />}
        <div className="dashboard-category-grid">
          {categories.map((item) => {
            return <button type="button" className="dashboard-category-item" key={item.key} onClick={() => setCategory(item.key)} aria-pressed={category === item.key}>
              <span className="dashboard-category-summary"><strong>{item.name}</strong>
                <span className="dashboard-category-count">{item.transactions.toLocaleString('en-US')} transactions</span>
                <Badge tone={item.highRiskTransactions ? 'high' : 'neutral'}>{item.highRiskTransactions.toLocaleString('en-US')} high risk</Badge>
              </span>
              <span className="dashboard-category-bar" role="meter" aria-valuemin={0} aria-valuemax={Math.max(categoryTotals.totalTransactions, 1)} aria-valuenow={item.transactions}
                aria-label={`${item.name}: ${item.transactions} of ${categoryTotals.totalTransactions} transactions`}>
                <span style={{ width: `${(item.transactions / Math.max(categoryTotals.totalTransactions, 1)) * 100}%` }} />
              </span>
            </button>;
          })}
        </div>
        {categoryTotals && !categories.length && <EmptyState compact title="No transactions to classify." />}
      </Panel>

      {PRESENTATION_FEATURES.assuranceAnalytics && !assigned && <AuditAnalytics />}

      {PRESENTATION_FEATURES.roleWorkspace && (
        <RoleWorkspace role={effectiveRole} transactions={transactions} />
      )}
    </div>
  );
}
