// Pure presentation models for the uploaded-data workspace. Every number comes
// from an authoritative Feed endpoint; nothing is estimated or back-filled.
export const UPLOADED_RULES = Object.freeze({
  segregation_of_duties: 'Segregation of Duties', approval_limits: 'Approval Limits', duplicate_payment: 'Duplicate Payments',
  invoice_splitting: 'Invoice Splitting', ghost_vendors: 'Ghost Vendors',
});

const count = (value) => (Number.isFinite(value) && value >= 0 ? value : null);
export const share = (part, total) => (Number.isFinite(part) && Number.isFinite(total) && total > 0 ? Math.round((part / total) * 1000) / 10 : null);

function parts(total, entries) {
  return entries.filter(([, , value]) => value !== null).map(([key, label, value, description]) => ({ key, label, value, description, percent: share(value, total) ?? 0 }));
}

export function uploadedSummaryModel(report) {
  const c = report?.counts ?? {};
  const total = count(c.transactions);
  if (total === null) return null;
  const completed = count(c.completed);
  const failed = count(c.failed_transactions);
  const scored = count(c.combined_risk_scored);
  const unscored = count(c.combined_risk_unscored);
  const notProcessed = completed === null ? null : Math.max(0, total - completed);
  const open = count(c.open_exceptions); const inReview = count(c.in_review); const closed = count(c.closed_exceptions);
  const departments = new Map();
  for (const item of Array.isArray(report.departments) ? report.departments : []) {
    const key = item?.category || 'Uncategorized';
    const current = departments.get(key) ?? { name: key, transactions: 0, flagged: 0 };
    current.transactions += count(item.transactions) ?? 0;
    current.flagged += count(item.failed_transactions) ?? 0;
    departments.set(key, current);
  }
  const departmentItems = [...departments.values()].sort((a, b) => b.transactions - a.transactions || a.name.localeCompare(b.name));
  // Saved combined-risk levels counted by the server for the whole file; used
  // when the file is too large to aggregate record by record in the browser.
  const r = report.risk ?? null;
  const riskCounts = r && [r.low, r.medium, r.high].every((value) => count(value) !== null)
    ? { low: r.low, medium: r.medium, high: r.high } : null;
  const average = r && r.average_risk_score !== null && r.average_risk_score !== undefined && Number.isFinite(Number(r.average_risk_score))
    ? Number(r.average_risk_score) : null;
  return {
    total, completed, failed, scored, unscored, notProcessed,
    risk: riskCounts ? { counts: riskCounts, scored: count(r.scored), aiScored: count(r.ai_scored), average } : null,
    processedPercent: share(completed, total), scoredPercent: share(scored, total), flaggedPercent: share(failed, completed),
    attention: open === null || inReview === null ? null : open + inReview,
    processing: parts(total, [
      ['done', 'Processed', completed, 'Rules evaluated'],
      ['pending', 'Pending', count(c.pending), 'Queued or auditing'],
      ['blocked', 'Blocked', count(c.blocked), 'Could not be processed'],
      ['other', 'Other unprocessed', count(c.other_unprocessed), 'Not yet queued'],
    ]),
    evaluation: parts(total, [
      ['scored', 'Combined risk scored', scored, 'All five controls evaluated and AI scored'],
      ['unscored', 'Processed without combined risk', unscored, 'Some controls could not be evaluated'],
      ['other', 'Not processed yet', notProcessed, 'No saved result'],
    ]),
    review: parts(failed ?? 0, [
      ['open', 'Open', open, 'Needs review'],
      ['review', 'In review', inReview, 'Reviewer assigned'],
      ['closed', 'Closed', closed, 'Decision recorded'],
    ]),
    rules: (Array.isArray(report.rules) ? report.rules : []).map((rule) => {
      const passed = count(rule.passed) ?? 0; const failedRule = count(rule.failed) ?? 0;
      const skipped = (count(rule.not_evaluated) ?? 0) + (count(rule.missing_or_unknown) ?? 0);
      const evaluated = passed + failedRule + skipped;
      return { key: rule.rule_key, name: UPLOADED_RULES[rule.rule_key] ?? String(rule.rule_key).replaceAll('_', ' '), passed, failed: failedRule, skipped, evaluated,
        segments: parts(evaluated, [['done', 'Passed', passed], ['failed', 'Failed', failedRule], ['unscored', 'Not evaluated', skipped]]) };
    }),
    departments: departmentItems.slice(0, 8),
    departmentsMore: Math.max(0, departmentItems.length - 8),
    departmentsTruncated: report.departments_truncated === true,
    currencies: (Array.isArray(report.currencies) ? report.currencies : []).map((item) => ({
      currency: item.currency || 'Unspecified', transactions: count(item.transactions), recorded: item.recorded_amount ?? null, flagged: item.failed_recorded_amount ?? null,
    })),
  };
}

// The Riyadh calendar day (UTC+03:00, no daylight saving) on which the newest
// record of the file arrived. Used to scope the Dashboard to the latest import
// through the backend's own arrival-period filter; earlier imports in the same
// file are left untouched and are reported separately.
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
export function latestImportPeriod(receivedAt) {
  const time = typeof receivedAt === 'string' ? Date.parse(receivedAt) : NaN;
  if (!Number.isFinite(time)) return null;
  const local = new Date(time + RIYADH_OFFSET_MS);
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - RIYADH_OFFSET_MS;
  return { period_start: new Date(start).toISOString(), period_end: new Date(start + 86400000).toISOString() };
}

// Coverage from server counts. Records with a combined risk score ran all five
// controls and the AI model. The rest are partial only when every rule was
// evaluated for every record except where a rule reports gaps; if any rule was
// skipped for all unscored records we cannot split partial from none, so the
// meter is omitted rather than guessed.
export function summaryCoverage(model) {
  if (!model || model.total === null || model.scored === null || model.completed === null) return null;
  const unscored = model.completed - model.scored;
  const anyRuleAlwaysRan = model.rules.some((rule) => rule.skipped === 0 && rule.evaluated === model.completed);
  if (unscored > 0 && !anyRuleAlwaysRan) return null;
  return { totalTransactions: model.total, fullyEvaluated: model.scored, partiallyEvaluated: unscored, notEvaluated: model.total - model.completed };
}

// Maps an authoritative uploaded (feed) record into the same presentation model
// the connected Transactions table uses. Only returned values are carried over;
// rule status is derived from the record's own saved rule results.
const FEED_RISK = Object.freeze({ LOW: 'Low Risk', MEDIUM: 'Medium Risk', HIGH: 'High Risk' });
const finite = (value) => (value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null);
export function feedRuleStatus(row) {
  if (row?.processing_status && row.processing_status !== 'COMPLETED') return 'Processing';
  const rules = Array.isArray(row?.rules) ? row.rules : [];
  // List pages return saved per-record coverage counts instead of rule rows.
  const c = row?.coverage;
  if (!rules.length && c && [c.total, c.evaluated, c.failed].every((v) => Number.isSafeInteger(v) && v >= 0) && c.total > 0) {
    if (c.failed > 0) return 'Review';
    if (c.evaluated === c.total) return 'Passed';
    return c.evaluated ? 'Partial' : 'Not Evaluated';
  }
  if (rules.some((rule) => rule?.status === 'FAILED')) return 'Review';
  const evaluated = rules.filter((rule) => ['PASSED', 'FAILED'].includes(rule?.status)).length;
  if (rules.length && evaluated === rules.length) return 'Passed';
  return evaluated ? 'Partial' : 'Not Evaluated';
}
export function adaptFeedTransaction(row) {
  if (!row || typeof row !== 'object' || typeof row.id !== 'string') return null;
  const riskScore = finite(row.risk_score);
  return Object.freeze({
    id: row.id,
    reference: typeof row.record_id === 'string' && row.record_id ? row.record_id : row.id,
    vendor: row.vendor_name ?? null,
    vendorId: null,
    category: row.category ?? null,
    amount: finite(row.amount),
    currency: row.currency ?? null,
    timestamp: row.source_date || row.transaction_timestamp || null,
    ruleStatus: feedRuleStatus(row),
    ruleScore: finite(row.rule_score),
    aiScore: finite(row.ai_score),
    riskScore,
    riskLevel: riskScore === null ? null : FEED_RISK[row.risk_level] ?? null,
    processing: Boolean(row.processing_status && row.processing_status !== 'COMPLETED'),
    failedRules: (Array.isArray(row.rules) ? row.rules : []).filter((rule) => rule?.status === 'FAILED').map((rule) => UPLOADED_RULES[rule.rule_key] ?? String(rule.rule_key).replaceAll('_', ' ')),
  });
}
// The only model approval that accepts SAR is the retail isolation forest
// (isolation_forest_v1, version 1.0.0); the database rejects any other SAR
// score. Its anomaly threshold is the saved metrics value (RETAIL_EVIDENCE).
export const SAR_MODEL = Object.freeze({ name: 'isolation_forest_v1', version: '1.0.0', threshold: 90.6 });
const money = (value, currency) => `${currency ? `${currency} ` : ''}${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Adds the anomaly classification and a plain statement of the saved results to
// an uploaded record. Every value is read from the record; nothing is inferred
// beyond the approved model's own threshold.
export function uploadedAssessment(detail) {
  if (!detail || typeof detail !== 'object') return detail;
  const ai = finite(detail.ai_score);
  if (ai === null || detail.anomaly_status !== 'SCORED' || detail.currency !== 'SAR') return detail;
  const anomalous = ai >= SAR_MODEL.threshold;
  const rules = Array.isArray(detail.rules) ? detail.rules : [];
  const failed = rules.filter((rule) => rule?.status === 'FAILED').map((rule) => UPLOADED_RULES[rule.rule_key] ?? String(rule.rule_key).replaceAll('_', ' '));
  const evaluated = rules.filter((rule) => ['PASSED', 'FAILED'].includes(rule?.status)).length;
  const amount = finite(detail.amount);
  const subject = amount !== null ? `Payment of ${money(amount, detail.currency)}${detail.vendor_name ? ` to ${detail.vendor_name}` : ''}` : 'This payment';
  const parts = [
    `${subject}: AI model ${SAR_MODEL.name} (v${SAR_MODEL.version}) returned an anomaly score of ${ai}/100, ${anomalous ? 'at or above' : 'below'} the model's ${SAR_MODEL.threshold} anomaly threshold, so it is ${anomalous ? 'classified as anomalous' : 'within the model baseline'}.`,
    `Accounting controls: ${failed.length} of ${evaluated || rules.length} failed${failed.length ? ` (${failed.join(', ')})` : ''}.`,
  ];
  const rule = finite(detail.rule_score); const risk = finite(detail.risk_score);
  if (rule !== null && risk !== null) parts.push(`Combined risk = 60% × ${rule} + 40% × ${ai} = ${risk} (${FEED_RISK[detail.risk_level] ?? detail.risk_level}).`);
  return { ...detail, anomaly: { is_anomalous: anomalous, threshold: SAR_MODEL.threshold }, explanation: parts.join(' ') };
}

export function adaptFeedPage(response) {
  const items = Array.isArray(response?.items) ? response.items.map(adaptFeedTransaction).filter(Boolean) : [];
  return { items, total: Number.isSafeInteger(response?.total) && response.total >= 0 ? response.total : items.length };
}

// Files up to this size are aggregated from their authoritative per-record
// results so the uploaded Dashboard can show the same risk visuals as the
// connected one. Larger files show the summary counts only.
export const UPLOADED_DETAIL_LIMIT = 2000;
const BANDS = Object.freeze([[0, 1000], [1000, 5000], [5000, 10000], [10000, 50000], [50000, 100000], [100000, null]]);

// Aggregates saved risk levels/scores, coverage and amount bands. Nothing is
// computed that the backend did not record: unscored rows stay unscored.
export function uploadedRiskModel(rows) {
  const list = Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object') : [];
  const riskCounts = { low: 0, medium: 0, high: 0 };
  let scoreSum = 0; let scored = 0; let full = 0; let partial = 0; let none = 0;
  const currencies = new Map();
  for (const row of list) {
    const risk = finite(row.risk_score);
    const level = risk === null ? null : String(row.risk_level ?? '').toLowerCase();
    if (risk !== null && Object.hasOwn(riskCounts, level)) { riskCounts[level] += 1; scoreSum += risk; scored += 1; }
    const evaluated = Number(row.coverage?.evaluated); const totalRules = Number(row.coverage?.total);
    if (row.processing_status && row.processing_status !== 'COMPLETED') none += 1;
    else if (Number.isFinite(evaluated) && Number.isFinite(totalRules) && totalRules > 0 && evaluated >= totalRules) full += 1;
    else if (Number.isFinite(evaluated) && evaluated > 0) partial += 1;
    else none += 1;
    const amount = finite(row.amount);
    if (amount !== null && amount >= 0) {
      const key = row.currency || null;
      if (!currencies.has(key)) currencies.set(key, []);
      currencies.get(key).push({ amount, level: risk === null ? null : level });
    }
  }
  // One currency per chart; the most common one is shown, never combined.
  const [currency, values = []] = [...currencies.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [null, []];
  const bands = BANDS.map(([lower, upper]) => {
    const inBand = values.filter((item) => item.amount >= lower && (upper === null || item.amount < upper));
    return { lower, upper, transactions: inBand.length, total_amount: inBand.reduce((sum, item) => sum + item.amount, 0),
      low: inBand.filter((item) => item.level === 'low').length, medium: inBand.filter((item) => item.level === 'medium').length,
      high: inBand.filter((item) => item.level === 'high').length, unscored: inBand.filter((item) => !['low', 'medium', 'high'].includes(item.level)).length };
  });
  const excluded = list.filter((row) => finite(row.amount) !== null).length - values.length;
  return {
    total: list.length, riskCounts, scored,
    average: scored ? Math.round((scoreSum / scored) * 100) / 100 : null,
    coverage: { totalTransactions: list.length, fullyEvaluated: full, partiallyEvaluated: partial, notEvaluated: none },
    bands: values.length ? { currency, bands, excluded_other_currency: excluded } : null,
  };
}

// Vendor rows from the server's vendor report (one row per vendor and
// currency). Values are carried as returned; amounts stay decimal strings for
// formatting and are never combined across currencies.
export function uploadedVendorModel(report) {
  if (!report || !Array.isArray(report.vendors)) return null;
  const rows = report.vendors.map((v) => {
    const scored = count(v.scored) ?? 0;
    const averageRisk = scored ? finite(v.average_risk_score) : null;
    return Object.freeze({
      key: `${v.vendor_id ?? ''}|${v.currency ?? ''}`,
      id: v.vendor_id ?? null,
      name: v.vendor_name ?? v.vendor_id ?? 'Vendor not provided',
      currency: v.currency ?? null,
      transactions: count(v.transactions) ?? 0,
      total: v.total_amount ?? null, average: v.average_amount ?? null, min: v.min_amount ?? null, max: v.max_amount ?? null,
      risk: { low: count(v.low) ?? 0, medium: count(v.medium) ?? 0, high: count(v.high) ?? 0, unscored: count(v.unscored) ?? 0 },
      scored,
      averageRisk,
      // Level of the vendor's average saved risk score (Low < 50, Medium < 75, High >= 75).
      riskLevel: averageRisk === null ? null : averageRisk >= 75 ? 'High Risk' : averageRisk >= 50 ? 'Medium Risk' : 'Low Risk',
      flagged: count(v.flagged) ?? 0,
      open: count(v.open_exceptions) ?? 0, inReview: count(v.in_review) ?? 0, closed: count(v.closed_exceptions) ?? 0,
      flaggedAmount: v.flagged_amount ?? null,
    });
  });
  return Object.freeze({
    rows, transactions: count(report.transactions), vendorCount: count(report.vendor_count),
    truncated: report.vendors_truncated === true, caseData: report.case_data_available === true,
  });
}
