import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import useApp from '../context/useApp';
import SummaryCards from '../components/SummaryCards';
import RecentTransactionsTable from '../components/RecentTransactionsTable';
import useAuthorization from '../auth/useAuthorization.js';
import { hasPermission, PERMISSIONS } from '../auth/roles.js';
import { dashboardService, dashboardCategoryFilter } from '../services/dashboardService.js';
import { transactionsService } from '../services/transactionsService.js';
import { analyticsService } from '../services/analyticsService.js';
import { alertsService } from '../services/alertsService.js';
import { PageHeader } from '../components/ui/Layout.jsx';
import { EmptyState } from '../components/RequestStateView.jsx';
import LiveTransactionDialog from '../components/LiveTransactionDialog.jsx';
import LiveStatusChip from '../components/LiveStatus.jsx';
import { canRunLiveTransaction } from '../services/liveTransaction.js';
import { ArrowRightIcon, RefreshIcon, SparkIcon, XIcon } from '../components/icons.jsx';
import useArrivalHighlight from '../hooks/useArrivalHighlight.js';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import {
  amountBandModel, attentionModel, auditActivityModel, categoryInsightModel, coverageModel, riskTrendModel,
} from '../dashboard/dashboardModels.js';
import {
  AmountBands, AttentionPanel, AuditActivity, CategoryInsights, DashboardCard, PeriodControl,
  RefreshNotice, RiskDistribution, RiskTrend, SectionError, SectionSkeleton, TrendSummary, WorkShortcuts,
} from '../dashboard/DashboardSections.jsx';
import SourceIndicator from '../workspace/SourceIndicator.jsx';
import '../dashboard/dashboard.css';

// Detailed analytics are served only to these roles; the Auditor never requests them.
const ANALYTICS_ROLES = Object.freeze(['ADMIN', 'SUPERVISOR']);

function ViewLink({ to, children }) {
  return <Link className="text-link" to={to}>{children}<ArrowRightIcon aria-hidden="true" /></Link>;
}

// Shared rendering of one authoritative resource inside a card.
function Section({ resource, title, skeleton = 'chart', children }) {
  if (resource.data === null) {
    if (resource.status === 'error') return <SectionError title={title} error={resource.error} onRetry={resource.retry} />;
    return <SectionSkeleton label={`Loading ${title.toLowerCase()}…`} variant={skeleton} />;
  }
  return <>{children(resource.data)}<RefreshNotice error={resource.refreshError} onRetry={resource.retry} /></>;
}

export default function Dashboard() {
  const { effectiveRole } = useAuthorization();
  const assigned = effectiveRole === 'AUDITOR';
  const analyticsAllowed = ANALYTICS_ROLES.includes(effectiveRole);
  const canRun = canRunLiveTransaction(effectiveRole);
  const location = useLocation();
  const navigate = useNavigate();
  const [liveOpen, setLiveOpen] = useState(false);
  const [period, setPeriod] = useState('30_DAYS');
  const [category, setCategory] = useState('');
  useEffect(() => {
    if (!location.state?.openLiveTransaction) return;
    if (canRunLiveTransaction(effectiveRole)) setLiveOpen(true);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate, effectiveRole]);
  const { dataRevision = 0, refreshApplicationData, alerts = [], alertsLoading = false, alertsError = null, realtimeState = null } = useApp();

  // Every section reloads on the shared, coalesced application refresh and
  // keeps its last authoritative data visible while it does.
  const summary = useAuthoritativeResource(({ signal }) => dashboardService.getSummary({ signal }),
    { refreshKey: dataRevision, errorMessage: 'The audit overview could not be loaded.', cacheKey: 'dashboard.summary' });
  const categories = useAuthoritativeResource(({ signal }) => dashboardService.getCategories({ signal }),
    { refreshKey: dataRevision, errorMessage: 'Category totals could not be loaded.', cacheKey: 'dashboard.categories' });
  const alertCounts = useAuthoritativeResource(({ signal }) => alertsService.getFilterOptions({ signal }),
    { refreshKey: dataRevision, errorMessage: 'Alert counts could not be loaded.', cacheKey: 'dashboard.alert-counts' });
  const analytics = useAuthoritativeResource(({ signal }) => analyticsService.getOverview(period, { signal }),
    { requestKey: period, refreshKey: dataRevision, enabled: analyticsAllowed, errorMessage: 'Risk analytics could not be loaded.', cacheKey: 'dashboard.analytics' });
  // Organization-wide view of risk by payment size (Admin/Supervisor only).
  // When the endpoint is not available the card is simply not shown.
  const bands = useAuthoritativeResource(({ signal }) => dashboardService.getAmountBands({ signal }),
    { refreshKey: dataRevision, enabled: analyticsAllowed, errorMessage: 'Risk by transaction size could not be loaded.', cacheKey: 'dashboard.bands' });
  const recent = useAuthoritativeResource(({ signal }) => transactionsService.list({ signal, query: {
    page: 1, page_size: 6, sort_by: 'newest', ...dashboardCategoryFilter(category),
  } }), { requestKey: category, refreshKey: dataRevision, errorMessage: 'Recent transactions could not be loaded.', cacheKey: 'dashboard.recent' });

  const summaryData = summary.data?.summary ?? null;
  const riskCounts = summary.data?.riskCounts ?? null;
  const attention = attentionModel({ alertCounts: alertCounts.data, summary: summaryData });
  const shownPeriod = analytics.dataKey ?? period;
  const trend = useMemo(() => (analytics.data ? riskTrendModel(analytics.data) : null), [analytics.data]);
  const bandModel = useMemo(() => (bands.data ? amountBandModel(bands.data) : null), [bands.data]);
  const activity = useMemo(() => (analytics.data ? auditActivityModel(analytics.data) : null), [analytics.data]);
  const coverage = useMemo(() => (analytics.data ? coverageModel(analytics.data.coverage) : null), [analytics.data]);
  const categoryModel = useMemo(() => (categories.data ? categoryInsightModel(categories.data) : null), [categories.data]);
  const recentAlerts = useMemo(() => [...alerts].sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? ''))), [alerts]);
  const arrivedAlerts = useArrivalHighlight(recentAlerts.slice(0, 2).map((alert) => alert.id), { ready: !alertsLoading && !alertsError, scopeKey: 'dashboard-recent-alerts' });
  const selectedCategory = categoryModel?.items.find((item) => item.key === category) ?? null;
  const analyticsStale = analytics.stale ? ' is-stale' : '';

  const header = <PageHeader eyebrow={assigned ? 'Assigned audit overview' : 'Continuous audit overview'} title="Dashboard"
    actions={<>
      <LiveStatusChip state={realtimeState} />
      <button className="btn btn-secondary" type="button" aria-label="Refresh dashboard" onClick={() => refreshApplicationData?.()}>
        <RefreshIcon width={15} height={15} aria-hidden="true" />Refresh
      </button>
      {canRun && <button type="button" className="btn btn-primary dash-live-action" onClick={() => setLiveOpen(true)}>
        <SparkIcon width={15} height={15} aria-hidden="true" />Run live transaction
      </button>}
    </>}>
    <SourceIndicator />
  </PageHeader>;

  const kpis = summary.data === null && summary.status === 'error'
    ? <div className="dash-card"><SectionError title="Audit overview unavailable" error={summary.error} onRetry={summary.retry} /></div>
    : <SummaryCards assigned={assigned} summary={summaryData} riskCounts={riskCounts} attention={attention} loading={summary.data === null} coverage={coverage} />;

  const distribution = <DashboardCard id="risk-distribution-heading" className="area-dist" title="Risk distribution" refreshing={summary.refreshing}
>
    <Section resource={summary} title="Risk distribution">
      {(data) => <RiskDistribution riskCounts={data.riskCounts} riskOverview={data.riskOverview} summary={data.summary} assigned={assigned} showAverage={false} />}
    </Section>
  </DashboardCard>;

  const attentionCard = <DashboardCard id="recent-alerts-heading" className="area-attention" title="Needs attention" refreshing={alertCounts.refreshing}
    actions={<ViewLink to="/alerts">View alerts</ViewLink>}>
    {summary.data === null && alertCounts.data === null && alertCounts.status !== 'error'
      ? <SectionSkeleton label="Loading alerts…" variant="rows" />
      : <><AttentionPanel compact attention={attention} alerts={recentAlerts} arrivedIds={arrivedAlerts} assigned={assigned} />
        {alertCounts.status === 'error' && <SectionError title="Alert counts unavailable" error={alertCounts.error} onRetry={alertCounts.retry} />}
        <RefreshNotice error={alertCounts.refreshError} onRetry={alertCounts.retry} />
        {alertsError && <SectionError title="Recent alerts unavailable" error={alertsError} onRetry={refreshApplicationData} />}</>}
  </DashboardCard>;

  const categoryCard = <DashboardCard id="category-heading" className="area-categories" title="Top categories" refreshing={categories.refreshing}
>
    <Section resource={categories} title="Category totals" skeleton="rows">
      {() => <CategoryInsights compact model={categoryModel} selected={category} onSelect={setCategory} assigned={assigned} />}
    </Section>
  </DashboardCard>;

  const recentCard = <DashboardCard id="recent-transactions-heading" className="area-recent dash-card-flush" refreshing={recent.refreshing}
    title={assigned ? 'Recent assigned transactions' : 'Recent transactions'}
    actions={<>
      {selectedCategory && <button type="button" className="filter-chip" onClick={() => setCategory('')} aria-label={`Clear category filter ${selectedCategory.name}`}>
        {selectedCategory.name}<XIcon width={13} height={13} aria-hidden="true" />
      </button>}
      <ViewLink to="/transactions">View transactions</ViewLink>
    </>}>
    <Section resource={recent} title="Recent transactions" skeleton="rows">
      {(data) => data.items.length
        ? <RecentTransactionsTable transactions={data.items} />
        : <EmptyState compact title={assigned ? 'No recent assigned transactions.' : selectedCategory ? 'No recent transactions in this category.' : 'No recent transactions.'} />}
    </Section>
  </DashboardCard>;

  return (
    <div className={`page dashboard-page dashboard-compact${assigned ? ' is-assigned' : ''}`}>
      {header}
      {canRun && liveOpen && <LiveTransactionDialog onClose={() => setLiveOpen(false)} onCreated={refreshApplicationData} alerts={alerts} />}
      {assigned && summaryData?.totalTransactions === 0 && <p className="dash-callout" role="status">No transactions currently assigned to you. Review your <Link to="/alerts">Alerts</Link> or <Link to="/cases">Cases</Link>.</p>}
      {kpis}
      <div className={`dash-grid is-compact${assigned ? ' is-assigned' : ''}`}>
        {distribution}
        {!assigned && bandModel && <DashboardCard id="amount-bands-heading" className="area-bands" title="Risk by transaction size" refreshing={bands.refreshing}
          actions={hasPermission(effectiveRole, PERMISSIONS.VIEW_AUDIT_RULES) ? <ViewLink to="/audit-rules">Control details</ViewLink> : null}>
          <AmountBands model={bandModel} />
          <RefreshNotice error={bands.refreshError} onRetry={bands.retry} />
        </DashboardCard>}
        {attentionCard}
        {recentCard}
        {!assigned && analytics.data === null && analytics.status === 'error' && <DashboardCard id="risk-analytics-heading" className="area-analytics-error" title="Risk analytics">
          <SectionError title="Risk analytics unavailable" error={analytics.error} onRetry={analytics.retry} />
        </DashboardCard>}
        {!assigned && trend?.observations.length >= 3 && <DashboardCard id="risk-trend-heading" className={`area-trend${analyticsStale}`} title="Risk trend" refreshing={analytics.refreshing}
          actions={<PeriodControl value={period} onChange={setPeriod} />}>
          <Section resource={analytics} title="Risk trend">
            {() => <><RiskTrend trend={trend} period={shownPeriod} /><TrendSummary trend={trend} /></>}
          </Section>
        </DashboardCard>}
        {!assigned && activity && (activity.alerts > 0 || activity.closed > 0) && <DashboardCard id="activity-heading" className={`area-activity${analyticsStale}`} title="Audit outcomes"
          refreshing={analytics.refreshing} actions={hasPermission(effectiveRole, PERMISSIONS.VIEW_REPORTS) ? <ViewLink to="/reports?type=business">Reports</ViewLink> : null}>
          <Section resource={analytics} title="Audit outcomes" skeleton="rows">
            {() => <AuditActivity compact activity={activity} period={shownPeriod} />}
          </Section>
        </DashboardCard>}
        {(categoryModel?.mode === 'ranked' || categories.status === 'error' || categories.refreshError) && categoryCard}
        {assigned && <DashboardCard id="work-heading" className="area-work" title="Your work"><WorkShortcuts attention={attention} /></DashboardCard>}
      </div>
    </div>
  );
}
