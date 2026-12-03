// Presentation helpers for the three report populations. Every value shown is
// read from a backend report response; nothing here generates report content.
import { formatUtcDate } from '../utils/dateTime.js';

export const REPORT_TYPES = Object.freeze({
  BUSINESS: Object.freeze({ key: 'business', title: 'Business report', roles: Object.freeze(['ADMIN', 'SUPERVISOR']),
    summary: 'Management report for selected Riyadh dates: risk priorities, control findings and follow-up.', formats: Object.freeze(['pdf', 'xlsx', 'html']),
    population: 'Application transactions' }),
  DAILY: Object.freeze({ key: 'daily', title: 'Daily audit summary', roles: Object.freeze(['ADMIN']),
    summary: 'Operational record of one UTC day: totals, alerts, rule violations and high-risk activity.', formats: Object.freeze(['xlsx']),
    population: 'Application transactions' }),
  FEED: Object.freeze({ key: 'feed', title: 'Feed summary', roles: Object.freeze(['ADMIN', 'SUPERVISOR']),
    summary: 'Uploaded company data, reported per source: processing, rule outcomes and review state.', formats: Object.freeze(['pdf', 'xlsx', 'html']),
    population: 'Uploaded source transactions' }),
});

export const FORMAT_LABELS = Object.freeze({ pdf: 'PDF', xlsx: 'Excel', html: 'HTML' });

export function reportTypesFor(role) {
  return Object.values(REPORT_TYPES).filter((type) => type.roles.includes(role));
}

// Main application report scope. Supervisor reports are team-scoped by the backend.
export function businessScopeLabel(scope, teamName = null) {
  if (scope === 'ORGANIZATION') return 'Organization';
  if (scope === 'TEAM') return teamName ? `Team · ${teamName}` : 'Team';
  return scope ? String(scope).replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : 'Scope unavailable';
}

export function feedScopeLabel(scope) {
  return ({ SOURCE: 'Whole source', TEAM_EXCEPTIONS: 'Team exceptions', SUPERVISOR_REVIEW_QUEUE: 'Your team review queue' })[scope] ?? 'Scope unavailable';
}

// One UTC report day, displayed as a calendar date without timezone drift.
export function utcDayLabel(periodStart) {
  return periodStart ? formatUtcDate(periodStart) : 'Date unavailable';
}

// The feed endpoint uses an inclusive start and an exclusive end at UTC
// midnight. People choose inclusive calendar days; the end is shifted here.
export function inclusiveDaysToUtcRange(from, to) {
  if (!from && !to) return { ok: true, range: null };
  if (!from || !to) return { ok: false, error: 'Choose both a start and an end day, or neither for all arrivals.' };
  const start = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(last.getTime()) || start.toISOString().slice(0, 10) !== from || last.toISOString().slice(0, 10) !== to) {
    return { ok: false, error: 'Choose valid calendar days.' };
  }
  if (last < start) return { ok: false, error: 'The end day must be on or after the start day.' };
  return { ok: true, range: { period_start: start.toISOString(), period_end: new Date(last.getTime() + 86400000).toISOString() } };
}

export function utcRangeToInclusiveDays(periodStart, periodEnd) {
  if (!periodStart || !periodEnd) return null;
  const end = new Date(new Date(periodEnd).getTime() - 86400000).toISOString();
  return { from: formatUtcDate(periodStart), to: formatUtcDate(end) };
}

export function dailyReportRequest(day) {
  const start = new Date(`${day}T00:00:00Z`);
  if (!day || Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== day) throw new TypeError('Choose a valid day.');
  return { type: 'DAILY', period_start: start.toISOString(), period_end: new Date(start.getTime() + 86400000).toISOString() };
}

const number = (value) => (value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null);

// Reads only fields the backend persisted in the report document.
export function businessPreviewModel(report) {
  const document = report?.document;
  if (!document?.metrics) return null;
  const metrics = document.metrics;
  const distribution = metrics.risk_distribution ?? {};
  const narrative = document.narrative ?? null;
  const aiStatus = narrative?.status ?? null;
  return Object.freeze({
    title: document.title ?? 'Business report',
    organization: document.organization_name ?? null,
    recipient: document.recipient ?? null,
    sender: document.sender ?? null,
    scope: businessScopeLabel(document.scope ?? report.scope, document.team_name),
    dataContext: document.data_context ?? null,
    asOf: document.as_of ?? null,
    approvalStatus: document.approval_status ?? null,
    generationStatus: document.generation_status ?? null,
    metrics: Object.freeze({
      total: number(metrics.total_transactions), evaluated: number(metrics.evaluated_transactions), coverage: number(metrics.coverage_percent),
      scored: number(metrics.scored_transactions), unscored: number(metrics.unscored_transactions), average: number(metrics.average_risk_score),
      exceptions: number(metrics.unique_exception_transactions), failures: number(metrics.rule_failure_occurrences),
      missingAmounts: number(metrics.missing_amount_or_currency),
    }),
    distribution: ['HIGH', 'MEDIUM', 'LOW'].map((level) => ({ level, count: number(distribution[level]) })),
    amounts: Array.isArray(metrics.amount_totals) ? metrics.amount_totals : [],
    highAmounts: Array.isArray(metrics.high_risk_amount_totals) ? metrics.high_risk_amount_totals : [],
    rules: Array.isArray(document.rules) ? document.rules : [],
    findings: Array.isArray(document.findings) ? document.findings : [],
    recommendations: Array.isArray(document.recommendations) ? document.recommendations : [],
    conclusion: document.conclusion ?? null,
    limitations: Array.isArray(document.limitations) ? document.limitations : [],
    methodology: document.methodology ?? null,
    terms: document.terms ?? null,
    // Commentary is optional; its absence never changes the backend findings.
    commentary: aiStatus === 'GENERATED' ? 'included'
      : aiStatus === 'EMPTY_PERIOD' ? 'empty'
        : aiStatus === 'UNAVAILABLE' || aiStatus === 'REJECTED' ? 'unavailable' : 'not-requested',
  });
}

export const reportStatusLabel = (status) => ({ COMPLETED: 'Ready', PENDING: 'Generating', RUNNING: 'Generating', GENERATING: 'Generating', FAILED: 'Failed' })[status] ?? (status ? String(status).toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : 'Unavailable');
export const reportStatusTone = (status) => ({ COMPLETED: 'low', FAILED: 'high' })[status] ?? 'neutral';

export function formatMoney(amount, currency) {
  const value = number(amount);
  if (value === null) return 'Unavailable';
  return `${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;
}

// Saves a fetched file and always releases the object URL.
export function saveBlob(blob, filename, { createUrl = (value) => URL.createObjectURL(value), revokeUrl = (url) => URL.revokeObjectURL(url), schedule = (fn) => setTimeout(fn, 1000) } = {}) {
  const url = createUrl(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.click();
  } finally {
    schedule(() => revokeUrl(url));
  }
}
