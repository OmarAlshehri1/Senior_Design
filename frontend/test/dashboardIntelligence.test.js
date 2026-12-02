import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import {
  attentionModel, auditActivityModel, categoryInsightModel, coverageModel, dashboardInsights, formatPercent,
  percentOf, riskTrendModel, ruleViolationRanking,
} from '../src/dashboard/dashboardModels.js';
import { INITIAL_RESOURCE, resourceReducer } from '../src/dashboard/useAuthoritativeResource.js';
import { adaptDashboardSummary } from '../src/services/dashboardService.js';
import { createAnalyticsService } from '../src/services/analyticsService.js';

let vite;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
});
after(async () => { await vite?.close(); });
const render = (component, props) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(component, props)));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const day = (date, average, extra = {}) => ({ date, average_risk_score: average, high_risk_transactions: 0, medium_risk_transactions: 0, low_risk_transactions: 0, alerts_created: 0, confirmed_issues: 0, false_positives: 0, ...extra });
const analytics = (series, rules = []) => ({ periodStart: series[0]?.date ?? null, periodEnd: null, riskTrends: { series }, ruleViolationTrends: { series: rules }, coverage: null });

test('KPI cards render backend values, valid percentages only, and no fixed totals', async () => {
  const { default: Cards } = await vite.ssrLoadModule('/src/components/SummaryCards.jsx');
  const html = text(render(Cards, { summary: { totalTransactions: 12480, transactionsEvaluated: 12410, highRiskTransactions: 532, activeAlerts: 46, averageRiskScore: 31.47 },
    riskCounts: { low: 10004, medium: 1874, high: 532 }, attention: { high: 18, medium: 28 } }));
  for (const value of ['12,480', '12,410', '532', '46', '99.4% evaluated', '4.3% of evaluated', '18 high · 28 medium']) assert.match(html, new RegExp(value.replace(/[.+]/g, '\\$&')));
  // Medium, Low, Average risk score and Evaluation coverage moved into the Risk distribution card.
  assert.doesNotMatch(html, /Medium risk|Low risk|Average risk score|Evaluation coverage|kpi-secondary/);
  const zero = text(render(Cards, { summary: { totalTransactions: 0, transactionsEvaluated: 0, highRiskTransactions: 0, activeAlerts: 0, averageRiskScore: 0 }, riskCounts: { low: 0, medium: 0, high: 0 } }));
  assert.doesNotMatch(zero, /NaN|Infinity|undefined/);
  assert.match(zero, /No transactions yet/);
  const loading = render(Cards, { loading: true });
  assert.match(loading, /skeleton/);
  assert.doesNotMatch(text(loading), /\d/);
  const sources = await Promise.all(['pages/Dashboard.jsx', 'components/SummaryCards.jsx', 'dashboard/dashboardModels.js', 'dashboard/DashboardSections.jsx', 'dashboard/RiskTrendChart.jsx']
    .map((file) => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')));
  assert.doesNotMatch(sources.join('\n'), /47[,.]?531|9[,.]?478/, 'no hardcoded dataset totals');
});

test('risk distribution percentages are exact, and a zero population is an explicit empty state', async () => {
  assert.equal(percentOf(532, 12410).toFixed(2), '4.29');
  assert.equal(percentOf(1, 0), null);
  assert.equal(formatPercent(4.2869), '4.3%');
  assert.equal(formatPercent(0.04), '<0.1%');
  assert.equal(formatPercent(100), '100%');
  const { RiskDistribution } = await vite.ssrLoadModule('/src/dashboard/DashboardSections.jsx');
  const html = text(render(RiskDistribution, { riskCounts: { low: 10004, medium: 1874, high: 532 }, riskOverview: { low: 81, medium: 15, high: 4 }, summary: { transactionsEvaluated: 12410, averageRiskScore: 31.47 } }));
  assert.match(html, /High risk 532 4\.3%/);
  assert.match(html, /Medium risk 1,874 15\.1%/);
  assert.match(html, /Low risk 10,004 80\.6%/);
  assert.match(html, /Average risk score 31\.5 \/100/);
  // One combined card: High / Medium / Low, average risk score and evaluation coverage.
  const coverage = coverageModel({ totalTransactions: 12480, fullyEvaluated: 12400, partiallyEvaluated: 10, notEvaluated: 70 });
  const combined = text(render(RiskDistribution, { riskCounts: { low: 10004, medium: 1874, high: 532 }, summary: { transactionsEvaluated: 12410, averageRiskScore: 31.47 }, coverage }));
  assert.match(combined, /High risk 532[\s\S]*Medium risk 1,874[\s\S]*Low risk 10,004[\s\S]*Average risk score 31\.5 \/100[\s\S]*Evaluation coverage 99\.4% ?fully evaluated[\s\S]*Full 12,400 Partial 10 None 70/);
  const empty = text(render(RiskDistribution, { riskCounts: { low: 0, medium: 0, high: 0 }, riskOverview: { low: 0, medium: 0, high: 0 }, assigned: true }));
  assert.match(empty, /No evaluated assigned transactions yet/);
  assert.doesNotMatch(empty, /0%/);
  assert.equal(adaptDashboardSummary({ total_transactions: 5, dataset: { label: 'Payments' } }).summary.dataset.label, 'Payments');
  assert.equal(adaptDashboardSummary({ total_transactions: 5 }).summary.dataset, null, 'dataset context only when the backend returns it');
});

test('risk trend plots authoritative observations only and never bridges missing days', () => {
  const model = riskTrendModel(analytics([
    day('2026-11-01', null), day('2026-11-02', 40), day('2026-11-03', 44), day('2026-11-04', null),
    day('2026-11-05', null), day('2026-11-06', 61.5, { high_risk_transactions: 4 }), day('2026-11-07', '38.25'), day('2026-11-08', 'bad'),
  ]));
  assert.deepEqual(model.observations.map((row) => row.date), ['2026-11-02', '2026-11-03', '2026-11-06', '2026-11-07']);
  assert.deepEqual(model.segments.map((segment) => segment.map((row) => row.date)), [['2026-11-02', '2026-11-03'], ['2026-11-06', '2026-11-07']]);
  assert.equal(model.peak.date, '2026-11-06');
  assert.equal(model.latest.average, 38.25);
  assert.equal(model.totalDays, 8);
  assert.equal(model.days.length, 8, 'no dates are added');
  const sparse = riskTrendModel(analytics([day('2026-11-01', null), day('2026-11-02', null)]));
  assert.equal(sparse.observations.length, 0);
  assert.equal(riskTrendModel(null).observations.length, 0);
});

test('rule violations are summed per rule, ranked, include all five controls, and handle ties', () => {
  const rows = ['2026-11-01', '2026-11-02'].flatMap((date, index) => [
    ['segregation_of_duties', 'Segregation of Duties', 1], ['approval_limits', 'Approval Limits', 6 + index], ['duplicate_payment', 'Duplicate Payments', 3],
    ['invoice_splitting', 'Invoice Splitting', 0], ['ghost_vendors', 'Ghost Vendors', 2],
  ].map(([rule_key, rule_name, violations]) => ({ date, rule_key, rule_name, violations })));
  const ranking = ruleViolationRanking(analytics([], rows));
  assert.deepEqual(ranking.items.map((rule) => [rule.ruleName, rule.total]), [['Approval Limits', 13], ['Duplicate Payments', 6], ['Ghost Vendors', 4], ['Segregation of Duties', 2], ['Invoice Splitting', 0]]);
  assert.equal(ranking.total, 25);
  assert.equal(ranking.items[0].share, 52);
  assert.equal(ranking.items[0].peakDay.date, '2026-11-02');
  assert.deepEqual(ranking.leaders.map((rule) => rule.ruleKey), ['approval_limits']);
  const tie = ruleViolationRanking(analytics([], [{ date: '2026-11-01', rule_key: 'ghost_vendors', violations: 2 }, { date: '2026-11-01', rule_key: 'approval_limits', violations: 2 }]));
  assert.deepEqual(tie.leaders.map((rule) => rule.ruleName), ['Approval Limits', 'Ghost Vendors']);
  const none = ruleViolationRanking(analytics([], []));
  assert.equal(none.items.length, 5);
  assert.equal(none.total, 0);
  assert.equal(none.leaders.length, 0);
});

test('coverage keeps Not evaluated visible and explains skipped controls', async () => {
  const model = coverageModel({ totalTransactions: 1000, fullyEvaluated: 850, partiallyEvaluated: 100, notEvaluated: 50, coveragePercentage: 95,
    exclusions: [{ reason: 'MISSING_REQUIRED_FIELDS', transactionCount: 90 }, { reason: 'MISSING_REQUIRED_FIELDS', transactionCount: 30 }, { reason: 'RULE_CONTEXT_UNAVAILABLE', transactionCount: 40 }] });
  assert.deepEqual(model.parts.map((part) => [part.label, part.value, part.percent]), [['Fully evaluated', 850, 85], ['Partially evaluated', 100, 10], ['Not evaluated', 50, 5]]);
  assert.deepEqual(model.topReasons[0], { label: 'Missing required fields', checks: 120 });
  assert.equal(coverageModel({ totalTransactions: null }), null);
  const { Coverage } = await vite.ssrLoadModule('/src/dashboard/DashboardSections.jsx');
  const html = text(render(Coverage, { coverage: model }));
  assert.match(html, /Not evaluated .*50 5%/);
  assert.match(html, /never counted as passed/);
});

test('audit outcomes total the period and only compute a rate when cases closed', () => {
  const activity = auditActivityModel(analytics([day('2026-11-01', null, { alerts_created: 3, confirmed_issues: 1, false_positives: 1 }), day('2026-11-02', 50, { alerts_created: 2, confirmed_issues: 2 })]));
  assert.deepEqual([activity.alerts, activity.confirmed, activity.falsePositives, activity.closed], [5, 3, 1, 4]);
  assert.equal(activity.confirmationRate, 75);
  assert.equal(auditActivityModel(analytics([day('2026-11-01', null)])).confirmationRate, null);
});

test('categories use a compact statement when only one named category exists', async () => {
  const single = categoryInsightModel({ totalTransactions: 10, items: [{ key: 'null', name: 'Uncategorized', transactions: 8, highRiskTransactions: 1 }, { key: '"Office"', name: 'Office', transactions: 2, highRiskTransactions: 0 }] });
  assert.equal(single.mode, 'single');
  const ranked = categoryInsightModel({ totalTransactions: 13, items: ['A', 'B', 'C', 'D', 'E', 'F'].map((name, index) => ({ key: JSON.stringify(name), name, transactions: 6 - index > 0 ? 6 - index : 1, highRiskTransactions: 0 })).slice(0, 6) });
  assert.equal(ranked.mode, 'ranked');
  assert.equal(ranked.items.length, 5);
  assert.equal(ranked.more, 1);
  assert.equal(categoryInsightModel({ totalTransactions: 0, items: [] }).mode, 'empty');
  const { CategoryInsights } = await vite.ssrLoadModule('/src/dashboard/DashboardSections.jsx');
  const html = text(render(CategoryInsights, { model: single, selected: '', onSelect: () => {} }));
  assert.match(html, /8 transactions are not categorized/);
  assert.doesNotMatch(render(CategoryInsights, { model: single, selected: '', onSelect: () => {} }), /category-bar/, 'no one-bar chart');
});

test('alert attention uses authoritative queue counts and falls back honestly', async () => {
  const queue = attentionModel({ alertCounts: { supported: true, counts: { active: 46, active_high: 18, active_medium: 28, reviewed: 120 } }, summary: { activeAlerts: 46 } });
  assert.deepEqual([queue.active, queue.high, queue.medium, queue.other], [46, 18, 28, 0]);
  const fallback = attentionModel({ alertCounts: { supported: false }, summary: { activeAlerts: 7 } });
  assert.deepEqual([fallback.active, fallback.high], [7, null]);
  assert.equal(attentionModel({ alertCounts: null, summary: null }), null);
  const { AttentionPanel } = await vite.ssrLoadModule('/src/dashboard/DashboardSections.jsx');
  const html = text(render(AttentionPanel, { attention: queue, alerts: [], arrivedIds: new Set() }));
  assert.match(html, /46 active alerts/);
  assert.match(html, /High risk 18/);
  assert.match(html, /Medium risk 28/);
  assert.match(text(render(AttentionPanel, { attention: null, alerts: [] })), /Alert counts are unavailable/);
});

test('insights are deterministic, at most three, and make no causal or financial claims', () => {
  const ranking = ruleViolationRanking(analytics([], [{ date: '2026-11-01', rule_key: 'approval_limits', violations: 82 }, { date: '2026-11-01', rule_key: 'ghost_vendors', violations: 38 }]));
  const coverage = coverageModel({ totalTransactions: 1000, fullyEvaluated: 895, partiallyEvaluated: 80, notEvaluated: 25, exclusions: [] });
  const insights = dashboardInsights({ riskCounts: { low: 10004, medium: 1874, high: 532 }, ranking, coverage, period: '30_DAYS' });
  assert.deepEqual(insights.map((item) => item.text), [
    'High-risk transactions represent 4.3% of evaluated transactions.',
    'Approval Limits recorded the most control violations in the last 30 days (82).',
    '89.5% of transactions were evaluated by all five controls.',
  ]);
  const auditor = dashboardInsights({ assigned: true, riskCounts: { low: 1, medium: 1, high: 1 }, summary: { totalTransactions: 3, transactionsEvaluated: 3, activeAlerts: 2 }, ranking, coverage, period: '30_DAYS' });
  assert.ok(auditor.length <= 3);
  assert.doesNotMatch(auditor.map((item) => item.text).join(' '), /Approval Limits|five controls/, 'Auditor insights never use organization analytics');
  assert.match(auditor.map((item) => item.text).join(' '), /2 active alerts are assigned to you/);
  const all = [...insights, ...auditor].map((item) => item.text).join(' ');
  assert.doesNotMatch(all, /fraud|because|caused|due to|recommend|should|invest|save money/i);
  assert.deepEqual(dashboardInsights({ riskCounts: { low: 0, medium: 0, high: 0 }, ranking: null, coverage: null }), []);
});

test('resource reducer keeps prior data on refresh, ignores a refresh failure, and never shows another period as current', () => {
  let state = resourceReducer(INITIAL_RESOURCE, { type: 'start' });
  assert.equal(state.status, 'loading');
  state = resourceReducer(state, { type: 'success', data: { v: 30 }, key: '30_DAYS' });
  state = resourceReducer(state, { type: 'start' });
  assert.deepEqual([state.status, state.refreshing, state.data.v], ['success', true, 30], 'background refresh keeps data');
  state = resourceReducer(state, { type: 'failure', error: 'offline', key: '30_DAYS' });
  assert.deepEqual([state.status, state.data.v, state.refreshError], ['success', 30, 'offline'], 'failed refresh keeps authoritative data');
  const switched = resourceReducer(state, { type: 'failure', error: 'offline', key: '7_DAYS' });
  assert.deepEqual([switched.status, switched.data], ['error', null], 'failure for a different period is not shown as that period');
  const initialFailure = resourceReducer(resourceReducer(INITIAL_RESOURCE, { type: 'start' }), { type: 'failure', error: 'down', key: 'k' });
  assert.deepEqual([initialFailure.status, initialFailure.data], ['error', null], 'failure is never turned into zero data');
});

test('analytics adapter carries the authoritative period bounds', async () => {
  const service = createAnalyticsService({ get: async () => ({ period_start: '2026-11-01', period_end: '2026-12-01', risk_trends: [], rule_violation_trends: [], coverage: null }) });
  const value = await service.getOverview('30_DAYS');
  assert.deepEqual([value.period, value.periodStart, value.periodEnd], ['30_DAYS', '2026-11-01', '2026-12-01']);
});

test('trend chart renders an accessible summary, data table and reduced-motion rules', async () => {
  const { default: Chart } = await vite.ssrLoadModule('/src/dashboard/RiskTrendChart.jsx');
  const model = riskTrendModel(analytics([day('2026-11-01', 40), day('2026-11-02', 45), day('2026-11-03', null), day('2026-11-04', 70)]));
  const html = render(Chart, { model, period: '7_DAYS', label: 'Daily average risk score, last 7 days' });
  assert.match(html, /role="group" aria-label="Daily average risk score, last 7 days\. Use left and right arrow keys/);
  assert.match(html, /3 of 4 days have risk observations/);
  assert.equal((html.match(/class="trend-line"/g) ?? []).length, 1, 'one line for the consecutive run; the isolated day is a dot');
  assert.match(html, /trend-dot is-isolated/);
  assert.match(html, /<table class="sr-only">[\s\S]*4 Nov 2026[\s\S]*70\.0/);
  const css = await readFile(new URL('../src/dashboard/dashboard.css', import.meta.url), 'utf8');
  assert.match(css, /prefers-reduced-motion: reduce\)[\s\S]*\.trend-line[\s\S]*animation: none/);
});

test('compact Dashboard controls and coverage keep negative states without explanatory paragraphs', async () => {
  const { RuleViolations, Coverage, AuditActivity, CategoryInsights } = await vite.ssrLoadModule('/src/dashboard/DashboardSections.jsx');
  const zeroRules = render(RuleViolations, { compact: true, ranking: ruleViolationRanking(analytics([])), period: '30_DAYS' });
  assert.match(text(zeroRules), /No control violations/);
  assert.equal((zeroRules.match(/<li/g) ?? []).length, 5);
  assert.doesNotMatch(zeroRules, /dash-empty|All five accounting controls are listed/);
  const coverage = coverageModel({ totalTransactions: 100, fullyEvaluated: 70, partiallyEvaluated: 20, notEvaluated: 10, exclusions: [{ reason: 'MISSING_REQUIRED_FIELDS', transactionCount: 25 }] });
  const compact = text(render(Coverage, { compact: true, coverage }));
  assert.match(compact, /70% fully evaluated/);
  assert.match(compact, /Partial 20 20%/);
  assert.match(compact, /Not evaluated 10 10%/);
  assert.match(compact, /Skipped: Missing required fields/);
  assert.doesNotMatch(compact, /Most common reason|Some controls lacked/);
  const allFull = { ...coverage, parts: coverage.parts.map(p => ({ ...p, value: p.key === 'full' ? 100 : 0 })) };
  assert.doesNotMatch(text(render(Coverage, { compact: true, coverage: allFull })), /Skipped:/);
  const activity = auditActivityModel(analytics([day('2026-11-01', 40, { alerts_created: 3, confirmed_issues: 1 })]));
  assert.doesNotMatch(render(AuditActivity, { compact: true, activity, period: '30_DAYS' }), /A false positive is|cases closed/);
  assert.equal(render(CategoryInsights, { compact: true, model: categoryInsightModel({ totalTransactions: 5, items: [{ key: 'null', name: 'Uncategorized', transactions: 5 }] }) }), '');
});
