// Pure, deterministic Dashboard models. Every value is taken or aggregated
// directly from authoritative backend responses; nothing is estimated,
// interpolated or generated.
import { formatDateOnly } from '../utils/dateTime.js';

export const DASHBOARD_PERIODS = Object.freeze([
  Object.freeze({ value: '7_DAYS', label: '7 Days', days: 7 }),
  Object.freeze({ value: '30_DAYS', label: '30 Days', days: 30 }),
  Object.freeze({ value: '90_DAYS', label: '90 Days', days: 90 }),
]);
export const RULES = Object.freeze([
  Object.freeze({ key: 'segregation_of_duties', name: 'Segregation of Duties' }),
  Object.freeze({ key: 'approval_limits', name: 'Approval Limits' }),
  Object.freeze({ key: 'duplicate_payment', name: 'Duplicate Payments' }),
  Object.freeze({ key: 'invoice_splitting', name: 'Invoice Splitting' }),
  Object.freeze({ key: 'ghost_vendors', name: 'Ghost Vendors' }),
]);
// Same boundaries as the backend risk scoring service.
export const RISK_THRESHOLDS = Object.freeze({ medium: 50, high: 75 });
const EXCLUSION_REASONS = Object.freeze({
  MISSING_REQUIRED_FIELDS: 'Missing required fields',
  RULE_CONTEXT_UNAVAILABLE: 'Rule context unavailable',
  RULE_NOT_EVALUATED: 'Rule not evaluated',
  EVALUATION_SNAPSHOT_MISSING: 'No evaluation recorded',
});

export const isCount = (value) => Number.isFinite(value) && value >= 0;
const count = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export function periodLabel(period) {
  const match = DASHBOARD_PERIODS.find((item) => item.value === period);
  return match ? `last ${match.days} days` : 'selected period';
}

// Percent of a whole; null when the denominator does not exist.
export function percentOf(part, total) {
  if (!isCount(part) || !isCount(total) || total === 0) return null;
  return (part / total) * 100;
}

export function formatPercent(value) {
  if (!Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.1) return '<0.1%';
  if (value < 100 && value > 99.9) return '>99.9%';
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

export const formatCount = (value) => (isCount(value) ? Math.round(value).toLocaleString('en-US') : '—');
export const formatScore = (value) => (Number.isFinite(value) ? (Math.round(value * 10) / 10).toFixed(1) : '—');

export function shortDate(value) {
  const full = formatDateOnly(value);
  return /\d{4}$/.test(full) ? full.replace(/\s\d{4}$/, '') : full;
}

const dayNumber = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(typeof value === 'string' ? value : '');
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000 : null;
};

// Risk trend: an observation is a day for which the backend returned an
// average risk score. Days without one are gaps; lines never bridge them.
export function riskTrendModel(analytics) {
  const rows = Array.isArray(analytics?.riskTrends?.series) ? analytics.riskTrends.series : [];
  const days = rows.map((row) => ({
    date: row?.date ?? null,
    day: dayNumber(row?.date),
    average: Number.isFinite(row?.average_risk_score) ? row.average_risk_score
      : (typeof row?.average_risk_score === 'string' && row.average_risk_score.trim() !== '' && Number.isFinite(Number(row.average_risk_score)) ? Number(row.average_risk_score) : null),
    high: count(row?.high_risk_transactions),
    medium: count(row?.medium_risk_transactions),
    low: count(row?.low_risk_transactions),
    alerts: count(row?.alerts_created),
    confirmed: count(row?.confirmed_issues),
    falsePositives: count(row?.false_positives),
  })).filter((row) => row.day !== null).sort((a, b) => a.day - b.day);
  const start = dayNumber(analytics?.periodStart) ?? days[0]?.day ?? null;
  const lastFromEnd = dayNumber(analytics?.periodEnd);
  const end = lastFromEnd !== null ? lastFromEnd - 1 : days.at(-1)?.day ?? null;
  const observations = days.filter((row) => row.average !== null);
  const segments = [];
  for (const point of observations) {
    const current = segments.at(-1);
    if (current && point.day - current.at(-1).day === 1) current.push(point);
    else segments.push([point]);
  }
  const peak = observations.reduce((best, row) => (!best || row.average > best.average ? row : best), null);
  return Object.freeze({
    days, observations, segments, start, end, peak, latest: observations.at(-1) ?? null,
    totalDays: start !== null && end !== null ? end - start + 1 : days.length,
  });
}

// Totals per rule across the returned days. Each daily value counts failed
// results from latest evaluations recorded that day, so the sum is a valid
// period total. All five rules are kept, including zero.
export function ruleViolationRanking(analytics) {
  const rows = Array.isArray(analytics?.ruleViolationTrends?.series) ? analytics.ruleViolationTrends.series : [];
  const byRule = new Map(RULES.map((rule, order) => [rule.key, { ruleKey: rule.key, ruleName: rule.name, order, total: 0, daily: [] }]));
  for (const row of rows) {
    const key = row?.rule_key;
    if (!byRule.has(key)) byRule.set(key, { ruleKey: key, ruleName: row?.rule_name ?? key, order: byRule.size, total: 0, daily: [] });
    const entry = byRule.get(key);
    const violations = count(row?.violations);
    entry.total += violations;
    entry.daily.push({ date: row?.date, day: dayNumber(row?.date), violations });
  }
  const total = [...byRule.values()].reduce((sum, rule) => sum + rule.total, 0);
  const max = Math.max(0, ...[...byRule.values()].map((rule) => rule.total));
  const items = [...byRule.values()]
    .map((rule) => {
      const daily = rule.daily.filter((day) => day.day !== null).sort((a, b) => a.day - b.day);
      const peakDay = daily.reduce((best, day) => (day.violations > (best?.violations ?? 0) ? day : best), null);
      return Object.freeze({ ...rule, daily, share: percentOf(rule.total, total), relative: max ? rule.total / max : 0,
        daysWithViolations: daily.filter((day) => day.violations > 0).length, peakDay });
    })
    .sort((a, b) => b.total - a.total || a.order - b.order);
  const leaders = max > 0 ? items.filter((rule) => rule.total === max) : [];
  return Object.freeze({ items, total, leaders });
}

export function auditActivityModel(analytics) {
  const trend = riskTrendModel(analytics);
  const totals = trend.days.reduce((sum, day) => ({
    alerts: sum.alerts + day.alerts, confirmed: sum.confirmed + day.confirmed, falsePositives: sum.falsePositives + day.falsePositives,
  }), { alerts: 0, confirmed: 0, falsePositives: 0 });
  const closed = totals.confirmed + totals.falsePositives;
  return Object.freeze({ ...totals, closed, confirmationRate: percentOf(totals.confirmed, closed),
    daily: trend.days.map((day) => ({ date: day.date, value: day.alerts })) });
}

export function coverageModel(coverage) {
  const total = coverage?.totalTransactions;
  if (!isCount(total)) return null;
  const parts = [
    { key: 'full', label: 'Fully evaluated', description: 'All five controls ran', value: coverage.fullyEvaluated },
    { key: 'partial', label: 'Partially evaluated', description: 'Some controls lacked required data', value: coverage.partiallyEvaluated },
    { key: 'none', label: 'Not evaluated', description: 'No control could run', value: coverage.notEvaluated },
  ].map((part) => ({ ...part, value: isCount(part.value) ? part.value : null, percent: percentOf(part.value, total) }));
  const reasons = new Map();
  for (const item of coverage.exclusions ?? []) {
    const label = EXCLUSION_REASONS[item.reason] ?? String(item.reason ?? 'Other').replaceAll('_', ' ').toLowerCase();
    reasons.set(label, (reasons.get(label) ?? 0) + count(item.transactionCount));
  }
  const topReasons = [...reasons.entries()].map(([label, checks]) => ({ label, checks }))
    .filter((item) => item.checks > 0).sort((a, b) => b.checks - a.checks).slice(0, 2);
  return Object.freeze({ total, parts, topReasons, fullPercent: parts[0].percent,
    coveragePercent: Number.isFinite(Number(coverage.coveragePercentage)) && coverage.coveragePercentage !== null ? Number(coverage.coveragePercentage) : null });
}

// Up to five categories by volume. When there is at most one named category,
// a compact statement replaces a ranked chart.
export function categoryInsightModel(categories) {
  const items = Array.isArray(categories?.items) ? categories.items : [];
  const total = categories?.totalTransactions;
  if (!items.length || !total) return Object.freeze({ mode: 'empty', total: total ?? 0, items: [] });
  const namedCount = items.filter((item) => item.key !== 'null').length;
  const uncategorized = items.find((item) => item.key === 'null') ?? null;
  const ranked = items.map((item) => Object.freeze({ ...item, share: percentOf(item.transactions, total), highShare: percentOf(item.highRiskTransactions, item.transactions) }));
  const max = Math.max(...ranked.map((item) => item.transactions));
  const top = ranked.slice(0, 5).map((item) => Object.freeze({ ...item, relative: max ? item.transactions / max : 0 }));
  return Object.freeze({
    mode: namedCount <= 1 ? 'single' : 'ranked',
    total, items: top, more: Math.max(0, items.length - top.length),
    uncategorizedShare: uncategorized ? percentOf(uncategorized.transactions, total) : null,
    primary: ranked[0],
  });
}

export function attentionModel({ alertCounts, summary }) {
  const counts = alertCounts?.supported ? alertCounts.counts : null;
  if (counts && isCount(counts.active)) {
    const high = isCount(counts.active_high) ? counts.active_high : null;
    const medium = isCount(counts.active_medium) ? counts.active_medium : null;
    const other = high !== null && medium !== null ? Math.max(0, counts.active - high - medium) : null;
    return Object.freeze({ source: 'queue', active: counts.active, high, medium, other, reviewed: isCount(counts.reviewed) ? counts.reviewed : null });
  }
  if (summary && isCount(summary.activeAlerts)) return Object.freeze({ source: 'summary', active: summary.activeAlerts, high: null, medium: null, other: null, reviewed: null });
  return null;
}

const names = (list) => (list.length <= 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

// At most three short, deterministic statements computed from returned values.
export function dashboardInsights({ assigned = false, riskCounts, summary, ranking, coverage, period }) {
  const insights = [];
  const scored = riskCounts ? riskCounts.low + riskCounts.medium + riskCounts.high : 0;
  const highShare = percentOf(riskCounts?.high, scored);
  if (highShare !== null) {
    insights.push({ key: 'high-share', tone: riskCounts.high ? 'high' : 'low', text: `High-risk transactions represent ${formatPercent(highShare)} of ${assigned ? 'your evaluated assigned' : 'evaluated'} transactions.` });
  }
  if (!assigned && ranking) {
    if (ranking.leaders.length) {
      const top = ranking.leaders[0].total;
      insights.push({ key: 'top-rule', tone: 'medium', text: ranking.leaders.length === 1
        ? `${ranking.leaders[0].ruleName} recorded the most control violations in the ${periodLabel(period)} (${formatCount(top)}).`
        : `${names(ranking.leaders.map((rule) => rule.ruleName))} share the most control violations in the ${periodLabel(period)} (${formatCount(top)} each).` });
    } else {
      insights.push({ key: 'top-rule', tone: 'low', text: `No control violations were recorded in the ${periodLabel(period)}.` });
    }
  }
  if (!assigned && coverage?.fullPercent !== null && coverage?.fullPercent !== undefined) {
    insights.push({ key: 'coverage', tone: 'info', text: `${formatPercent(coverage.fullPercent)} of transactions were evaluated by all five controls.` });
  } else if (assigned && summary) {
    const evaluated = percentOf(summary.transactionsEvaluated, summary.totalTransactions);
    if (evaluated !== null) insights.push({ key: 'evaluated', tone: 'info', text: `${formatPercent(evaluated)} of your assigned transactions have a risk evaluation.` });
    if (isCount(summary.activeAlerts)) insights.push({ key: 'assigned-alerts', tone: summary.activeAlerts ? 'medium' : 'low', text: summary.activeAlerts === 1 ? '1 active alert is assigned to you.' : `${formatCount(summary.activeAlerts)} active alerts are assigned to you.` });
  }
  return insights.slice(0, 3);
}

// Risk by transaction size. Bands, counts and amounts are returned by the
// backend; the model only orders them and computes bar proportions.
export function compactMoney(value, currency) {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  const [divisor, suffix] = abs >= 1e9 ? [1e9, 'B'] : abs >= 1e6 ? [1e6, 'M'] : abs >= 1e3 ? [1e3, 'K'] : [1, ''];
  const number = value / divisor;
  const text = `${Number.isInteger(number) ? number : number.toFixed(number < 10 ? 1 : 0)}${suffix}`;
  return currency === 'USD' ? `$${text}` : `${text}${currency ? ` ${currency}` : ''}`;
}
export function bandLabel(lower, upper, currency) {
  if (upper === null) return `${compactMoney(lower, currency)}+`;
  if (lower === 0) return `Under ${compactMoney(upper, currency)}`;
  return `${compactMoney(lower, currency)}–${compactMoney(upper, currency).replace(/^\$/, '')}`;
}
export function amountBandModel(data) {
  const bands = Array.isArray(data?.bands) ? data.bands : [];
  if (!bands.length) return null;
  const currency = typeof data.currency === 'string' ? data.currency : null;
  const items = bands.map((band) => Object.freeze({
    key: `${band.lower}-${band.upper ?? 'up'}`,
    label: bandLabel(Number(band.lower), band.upper == null ? null : Number(band.upper), currency),
    transactions: count(band.transactions), amount: Number(band.total_amount),
    low: count(band.low), medium: count(band.medium), high: count(band.high), unscored: count(band.unscored),
    amountLabel: compactMoney(Number(band.total_amount), currency),
  }));
  const max = Math.max(0, ...items.map((item) => item.transactions));
  const total = items.reduce((sum, item) => sum + item.transactions, 0);
  const elevated = items.reduce((sum, item) => sum + item.medium + item.high, 0);
  const top = elevated ? [...items].sort((a, b) => (b.medium + b.high) - (a.medium + a.high))[0] : null;
  return Object.freeze({ currency, items, max, total, elevated, top,
    topShare: top ? percentOf(top.medium + top.high, elevated) : null,
    excluded: count(data.excluded_other_currency) });
}
