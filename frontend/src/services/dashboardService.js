import { apiClient } from './apiClient.js';

export function adaptDashboardCategories(value) {
  if (!Array.isArray(value?.items) || !Number.isSafeInteger(value?.total_transactions)) {
    throw new Error('Category totals are unavailable.');
  }
  if (value.total_transactions < 0 || value.items.some((row) =>
    !row || !(row.category === null || (typeof row.category === 'string' && row.category.length > 0))
    || !Number.isSafeInteger(row.transactions) || row.transactions < 0
    || !Number.isSafeInteger(row.high_risk_transactions) || row.high_risk_transactions < 0
    || row.high_risk_transactions > row.transactions)
    || value.items.reduce((total, row) => total + row.transactions, 0) !== value.total_transactions) {
    throw new Error('Category totals are unavailable.');
  }
  return Object.freeze({
    totalTransactions: value.total_transactions,
    scope: typeof value.scope === 'string' ? value.scope : null,
    items: Object.freeze(value.items.map((row) => Object.freeze({
      key: JSON.stringify(row.category),
      name: row.category ?? 'Uncategorized',
      transactions: row.transactions,
      highRiskTransactions: row.high_risk_transactions,
    }))),
  });
}

export function dashboardCategoryFilter(key) {
  if (key === '') return {};
  const category = JSON.parse(key);
  return category === null ? { uncategorized: true } : { category };
}

function adaptDataset(value) {
  if (!value || typeof value !== 'object' || typeof value.label !== 'string' || !value.label.trim()) return null;
  return Object.freeze({ label: value.label.trim(), currency: typeof value.currency === 'string' ? value.currency : null });
}

export function adaptDashboardSummary(value) {
  const low = Number(value?.low_risk_transactions ?? 0);
  const medium = Number(value?.medium_risk_transactions ?? 0);
  const high = Number(value?.high_risk_transactions ?? 0);
  const evaluated = low + medium + high;
  if (evaluated === 0) return Object.freeze({
    summary: Object.freeze({ totalTransactions: Number(value?.total_transactions ?? 0), transactionsEvaluated: Number(value?.transactions_evaluated ?? 0), highRiskTransactions: high, averageRiskScore: Number(value?.average_risk_score ?? 0), activeAlerts: Number(value?.active_alerts ?? 0), generatedAt: value?.generated_at ?? null, dataset: adaptDataset(value?.dataset) }),
    riskCounts: Object.freeze({ low, medium, high }), riskOverview: Object.freeze({ low: 0, medium: 0, high: 0 }),
  });
  const percent = (count) => evaluated ? Math.floor((count / evaluated) * 100) : 0;
  const percentages = { low: percent(low), medium: percent(medium), high: percent(high) };
  const remainder = 100 - percentages.low - percentages.medium - percentages.high;
  const fractions = [['low', low], ['medium', medium], ['high', high]]
    .map(([key, count]) => ({ key, fraction: evaluated ? (count / evaluated) * 100 - percentages[key] : 0 }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < remainder; i += 1) percentages[fractions[i]?.key ?? 'low'] += 1;
  return Object.freeze({
    summary: Object.freeze({
      totalTransactions: Number(value?.total_transactions ?? 0),
      transactionsEvaluated: Number(value?.transactions_evaluated ?? 0),
      highRiskTransactions: high,
      averageRiskScore: Number(value?.average_risk_score ?? 0),
      activeAlerts: Number(value?.active_alerts ?? 0),
      generatedAt: value?.generated_at ?? null,
      dataset: adaptDataset(value?.dataset),
    }),
    riskCounts: Object.freeze({ low, medium, high }),
    riskOverview: Object.freeze(percentages),
  });
}

// Audit work progress (Dashboard). Scope is decided by the backend from the
// signed-in account: ORGANIZATION (Admin), TEAM (Supervisor), OWN (Auditor).
// Malformed or inconsistent data is rejected so the card never draws invented values.
const WORK_SCOPES = Object.freeze({ ADMIN: 'ORGANIZATION', SUPERVISOR: 'TEAM', AUDITOR: 'OWN' });
const CASE_KEYS = Object.freeze([['open', 'open'], ['investigating', 'investigating'], ['escalated', 'escalated'],
  ['resolved', 'resolved'], ['resolution_requested', 'resolutionRequested'], ['closed', 'closed']]);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

export function adaptWorkProgress(value, role) {
  const fail = () => { throw new Error('Audit progress is unavailable.'); };
  if (!value || typeof value !== 'object') fail();
  const scope = value.scope;
  if (!Object.values(WORK_SCOPES).includes(scope) || (role && WORK_SCOPES[role] !== scope)) fail();
  const alerts = value.alerts;
  const cases = value.cases;
  if (!alerts || !cases || !Array.isArray(value.members)) fail();
  if (!['in_review', 'reviewed', 'assigned'].every((key) => isCount(alerts[key]))) fail();
  if (scope === 'ORGANIZATION' ? !isCount(alerts.unassigned) : alerts.unassigned !== null && alerts.unassigned !== undefined) fail();
  if (scope !== 'ORGANIZATION' && alerts.assigned !== alerts.in_review + alerts.reviewed) fail();
  // EXPO demonstration states are reported separately and are part of the totals.
  const demoReviewed = alerts.demo_reviewed ?? 0;
  const demoInReview = alerts.demo_in_review ?? 0;
  if (!isCount(demoReviewed) || !isCount(demoInReview) || demoReviewed > alerts.reviewed || demoInReview > alerts.in_review) fail();
  if (!isCount(cases.total) || !isCount(cases.overdue) || !CASE_KEYS.every(([key]) => isCount(cases[key]))
    || CASE_KEYS.reduce((sum, [key]) => sum + cases[key], 0) !== cases.total || cases.overdue > cases.total - cases.closed) fail();
  if (scope !== 'TEAM' && value.members.length) fail();
  const members = value.members.map((row) => {
    if (!row || typeof row.user_id !== 'string' || typeof row.name !== 'string'
      || !['assigned', 'reviewed', 'remaining', 'open_cases', 'closed_cases', 'overdue_cases'].every((key) => isCount(row[key]))
      || row.assigned !== row.reviewed + row.remaining || row.overdue_cases > row.open_cases
      || !isCount(row.demo_reviewed ?? 0) || (row.demo_reviewed ?? 0) > row.reviewed) fail();
    return Object.freeze({ id: row.user_id, name: row.name.trim() || 'Team member', role: row.role ?? null,
      assigned: row.assigned, reviewed: row.reviewed, remaining: row.remaining, demoReviewed: row.demo_reviewed ?? 0,
      openCases: row.open_cases, closedCases: row.closed_cases, overdueCases: row.overdue_cases });
  });
  return Object.freeze({
    scope,
    team: scope === 'TEAM' && typeof value.team?.name === 'string' ? Object.freeze({ id: value.team.id ?? null, name: value.team.name }) : null,
    alerts: Object.freeze({ unassigned: scope === 'ORGANIZATION' ? alerts.unassigned : null,
      inReview: alerts.in_review, reviewed: alerts.reviewed, assigned: alerts.assigned, demoReviewed, demoInReview }),
    cases: Object.freeze({ total: cases.total, overdue: cases.overdue,
      ...Object.fromEntries(CASE_KEYS.map(([key, name]) => [name, cases[key]])) }),
    members: Object.freeze(members),
  });
}

export function createDashboardService(client = apiClient) {
  return Object.freeze({
    async getWorkProgress(role, options = {}) {
      return adaptWorkProgress(await client.get('/dashboard/work-progress', options), role);
    },
    async getCategories(options = {}) {
      return adaptDashboardCategories(await client.get('/dashboard/categories', options));
    },
    async getSummary(options = {}) {
      return adaptDashboardSummary(await client.get('/dashboard/summary', options));
    },
  });
}

export const dashboardService = createDashboardService();
