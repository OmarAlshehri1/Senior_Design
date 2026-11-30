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
import DateTime from '../components/DateTime.jsx';
import { canRunLiveTransaction } from '../services/liveTransaction.js';
import { ArrowRightIcon, RefreshIcon, SparkIcon, XIcon } from '../components/icons.jsx';
import useArrivalHighlight from '../hooks/useArrivalHighlight.js';
import useAuthoritativeResource from '../dashboard/useAuthoritativeResource.js';
import {
  attentionModel, auditActivityModel, categoryInsightModel, coverageModel, dashboardInsights,
  periodLabel, riskTrendModel, ruleViolationRanking,
} from '../dashboard/dashboardModels.js';
import {
  AttentionPanel, AuditActivity, CategoryInsights, Coverage, DashboardCard, InsightsStrip, PeriodControl,
  RefreshNotice, RiskDistribution, RiskTrend, RuleViolations, SectionError, SectionSkeleton, TrendSummary, WorkShortcuts,
} from '../dashboard/DashboardSections.jsx';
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
    { refreshKey: dataRevision, errorMessage: 'The audit overview could not be loaded.' });
  const categories = useAuthoritativeResource(({ signal }) => dashboardService.getCategories({ signal }),
    { refreshKey: dataRevision, errorMessage: 'Category totals could not be loaded.' });
  const alertCounts = useAuthoritativeResource(({ signal }) => alertsService.getFilterOptions({ signal }),
    { refreshKey: dataRevision, errorMessage: 'Alert counts could not be loaded.' });
  const analytics = useAuthoritativeResource(({ signal }) => analyticsService.getOverview(period, { signal }),
    { requestKey: period, refreshKey: dataRevision, enabled: analyticsAllowed, errorMessage: 'Risk analytics could not be loaded.' });
  const recent = useAuthoritativeResource(({ signal }) => transactionsService.list({ signal, query: {
    page: 1, page_size: 6, sort_by: 'newest', ...dashboardCategoryFilter(category),
  } }), { requestKey: category, refreshKey: dataRevision, errorMessage: 'Recent transactions could not be loaded.' });

  const summaryData = summary.data?.summary ?? null;
  const riskCounts = summary.data?.riskCounts ?? null;
  const attention = attentionModel({ alertCounts: alertCounts.data, summary: summaryData });
  const shownPeriod = analytics.dataKey ?? period;
  const trend = useMemo(() => (analytics.data ? riskTrendModel(analytics.data) : null), [analytics.data]);
  const ranking = useMemo(() => (analytics.data ? ruleViolationRanking(analytics.data) : null), [analytics.data]);
  const activity = useMemo(() => (analytics.data ? auditActivityModel(analytics.data) : null), [analytics.data]);
  const coverage = useMemo(() => (analytics.data ? coverageModel(analytics.data.coverage) : null), [analytics.data]);
  const categoryModel = useMemo(() => (categories.data ? categoryInsightModel(categories.data) : null), [categories.data]);
  const insights = useMemo(() => dashboardInsights({ assigned, riskCounts, summary: summaryData, ranking, coverage, period: shownPeriod }),
    [assigned, riskCounts, summaryData, ranking, coverage, shownPeriod]);
  const recentAlerts = useMemo(() => [...alerts].sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? ''))), [alerts]);
  const arrivedAlerts = useArrivalHighlight(recentAlerts.slice(0, 2).map((alert) => alert.id), { ready: !alertsLoading && !alertsError, scopeKey: 'dashboard-recent-alerts' });
  const selectedCategory = categoryModel?.items.find((item) => item.key === category) ?? null;
  const analyticsStale = analytics.stale ? ' is-stale' : '';

  const header = <PageHeader eyebrow={assigned ? 'Assigned audit overview' : 'Continuous audit overview'} title="Dashboard"
    description={assigned ? 'Risk across your assigned work.' : 'Where risk sits today and what needs attention next.'}
    actions={<>
      <LiveStatusChip state={realtimeState} />
      <button className="btn btn-secondary" type="button" aria-label="Refresh dashboard" onClick={() => refreshApplicationData?.()}>
        <RefreshIcon width={15} height={15} aria-hidden="true" />Refresh
      </button>
      {canRun && <button type="button" className="btn btn-primary dash-live-action" onClick={() => setLiveOpen(true)}>
        <SparkIcon width={15} height={15} aria-hidden="true" />Run live transaction
      </button>}
    </>}>
    {summaryData && <p className="dash-context">
      {summaryData.dataset && <span>Dataset <strong>{summaryData.dataset.label}</strong></span>}
      {summaryData.generatedAt && <span>Calculated <DateTime value={summaryData.generatedAt} timeOnly showZone /></span>}
    </p>}
  </PageHeader>;

  const kpis = summary.data === null && summary.status === 'error'
    ? <div className="dash-card"><SectionError title="Audit overview unavailable" error={summary.error} onRetry={summary.retry} /></div>
    : <SummaryCards assigned={assigned} summary={summaryData} riskCounts={riskCounts} attention={attention} loading={summary.data === null} />;

  const distribution = <DashboardCard id="risk-distribution-heading" className="area-dist" title="Risk distribution" refreshing={summary.refreshing}
    description={assigned ? 'Latest risk level across your assigned work.' : 'Latest risk level of every evaluated transaction.'}>
    <Section resource={summary} title="Risk distribution">
      {(data) => <RiskDistribution riskCounts={data.riskCounts} riskOverview={data.riskOverview} summary={data.summary} assigned={assigned} />}
    </Section>
  </DashboardCard>;

  const attentionCard = <DashboardCard id="recent-alerts-heading" className="area-attention" title="Needs attention" refreshing={alertCounts.refreshing}
    description={assigned ? 'Active alerts in your queue.' : 'Active alerts in your scope.'} actions={<ViewLink to="/alerts">View alerts</ViewLink>}>
    {summary.data === null && alertCounts.data === null && alertCounts.status !== 'error'
      ? <SectionSkeleton label="Loading alerts…" variant="rows" />
      : <AttentionPanel attention={attention} alerts={recentAlerts} arrivedIds={arrivedAlerts} assigned={assigned} />}
  </DashboardCard>;

  const categoryCard = <DashboardCard id="category-heading" className="area-categories" title="Top categories" refreshing={categories.refreshing}
    description={categories.data?.scope === 'ASSIGNED' || assigned ? 'Your assigned transactions by category.' : 'Transactions by recorded business category.'}>
    <Section resource={categories} title="Category totals" skeleton="rows">
      {() => <CategoryInsights model={categoryModel} selected={category} onSelect={setCategory} assigned={assigned} />}
    </Section>
  </DashboardCard>;

  const recentCard = <DashboardCard id="recent-transactions-heading" className="area-recent dash-card-flush" refreshing={recent.refreshing}
    title={assigned ? 'Recent assigned transactions' : 'Recent transactions'}
    description={assigned ? 'Latest payments linked to your assigned work.' : 'Latest evaluated payments.'}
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
    <div className={`page dashboard-page${assigned ? ' is-assigned' : ''}`}>
      {header}
      {canRun && liveOpen && <LiveTransactionDialog onClose={() => setLiveOpen(false)} onCreated={refreshApplicationData} alerts={alerts} />}
      {assigned && summaryData?.totalTransactions === 0 && <p className="dash-callout" role="status">No transactions currently assigned to you. Review your <Link to="/alerts">Alerts</Link> or <Link to="/cases">Cases</Link>.</p>}
      {kpis}
      <InsightsStrip insights={insights} />

      {assigned ? <div className="dash-grid is-assigned">
        {distribution}
        {attentionCard}
        {categoryCard}
        {recentCard}
        <DashboardCard id="work-heading" className="area-work" title="Your work" description="Open the queues assigned to you.">
          <WorkShortcuts attention={attention} />
        </DashboardCard>
      </div> : <div className={`dash-grid${analytics.data === null && analytics.status === 'error' ? ' has-analytics-error' : ''}`}>
        {distribution}
        {analytics.data === null && analytics.status === 'error' ? <DashboardCard id="risk-analytics-heading" className="area-analytics-error" title="Risk analytics">
          <SectionError title="Risk analytics unavailable" error={analytics.error} onRetry={analytics.retry} />
        </DashboardCard> : <>
          <DashboardCard id="risk-trend-heading" className={`area-trend${analyticsStale}`} title="Risk trend" refreshing={analytics.refreshing}
            description="Daily average risk score from recorded evaluations." actions={<PeriodControl value={period} onChange={setPeriod} />}>
            <Section resource={analytics} title="Risk trend">
              {() => <><RiskTrend trend={trend} period={shownPeriod} /><TrendSummary trend={trend} /></>}
            </Section>
          </DashboardCard>
          <DashboardCard id="rule-violations-heading" className={`area-rules${analyticsStale}`} title="Control violations" refreshing={analytics.refreshing}
            description={`Failed accounting-control results, ${periodLabel(shownPeriod)}.`}
            actions={hasPermission(effectiveRole, PERMISSIONS.VIEW_AUDIT_RULES) ? <ViewLink to="/audit-rules">Audit rules</ViewLink> : null}>
            <Section resource={analytics} title="Control violations" skeleton="rows">
              {() => <RuleViolations ranking={ranking} period={shownPeriod} />}
            </Section>
          </DashboardCard>
          <DashboardCard id="coverage-heading" className={`area-coverage${analyticsStale}`} title="Evaluation coverage" refreshing={analytics.refreshing}
            description="Latest evaluation of every stored transaction.">
            <Section resource={analytics} title="Evaluation coverage" skeleton="rows">
              {() => <Coverage coverage={coverage} />}
            </Section>
          </DashboardCard>
        </>}
        {attentionCard}
        {analytics.data !== null || analytics.status !== 'error' ? <DashboardCard id="activity-heading" className={`area-activity${analyticsStale}`} title="Audit outcomes"
          refreshing={analytics.refreshing} description={`Alerts and closed cases, ${periodLabel(shownPeriod)}.`}
          actions={hasPermission(effectiveRole, PERMISSIONS.VIEW_REPORTS) ? <ViewLink to="/reports?type=business">Reports</ViewLink> : null}>
          <Section resource={analytics} title="Audit outcomes" skeleton="rows">
            {() => <AuditActivity activity={activity} period={shownPeriod} />}
          </Section>
        </DashboardCard> : null}
        {categoryCard}
        {recentCard}
      </div>}
    </div>
  );
}
