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
  businessPreviewModel, businessScopeLabel, dailyReportRequest, feedScopeLabel, inclusiveDaysToUtcRange, REPORT_TYPES,
  reportStatusLabel, reportTypesFor, saveBlob, utcRangeToInclusiveDays,
} from '../src/reports/reportModels.js';
import { createReportsService } from '../src/services/reportsService.js';
import { businessReportRequest } from '../src/services/businessReportsService.js';
import { createBusinessReportController } from '../src/utils/businessReportState.js';

let vite;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
});
after(async () => { await vite?.close(); });
const render = (component, props, wrap = (node) => node) => renderToStaticMarkup(createElement(MemoryRouter, null, wrap(createElement(component, props))));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const document = (overrides = {}) => ({ id: 'r-1', scope: 'TEAM', document: { approval_status: 'DRAFT', generation_status: 'COMPLETED', scope: 'TEAM', team_name: 'Riyadh team', data_context: 'DEMONSTRATION',
  metrics: { total_transactions: 10, evaluated_transactions: 9, coverage_percent: '90.00', average_risk_score: '41.20', risk_distribution: { LOW: 6, MEDIUM: 2, HIGH: 2 }, unique_exception_transactions: 3,
    amount_totals: [{ currency: 'SAR', amount: '1200.50', transactions: 8 }, { currency: 'USD', amount: '30', transactions: 2 }], high_risk_amount_totals: [] },
  rules: [{ key: 'approval_limits', name: 'Approval Limits', evaluated: 9, failed: 2, not_evaluated: 1 }],
  findings: [{ id: 'F1', title: 'Risk priorities', text: '2 of 10 transactions are classified HIGH.', analysis: { recommended_review: 'Start with the linked higher-risk transactions first.' }, analysis_source: 'BASELINE' }],
  recommendations: [], conclusion: 'Review priorities are identified.', limitations: [], narrative: { status: 'NOT_REQUESTED' }, ...overrides } });

test('report types are exposed only to roles the backend authorizes', () => {
  assert.deepEqual(reportTypesFor('ADMIN').map((type) => type.key), ['business', 'daily', 'feed']);
  assert.deepEqual(reportTypesFor('SUPERVISOR').map((type) => type.key), ['business', 'feed']);
  assert.deepEqual(reportTypesFor('AUDITOR'), []);
  assert.deepEqual(REPORT_TYPES.DAILY.formats, ['xlsx'], 'daily summaries are Excel only');
  assert.deepEqual(REPORT_TYPES.BUSINESS.formats, ['pdf', 'xlsx', 'html']);
  assert.deepEqual(REPORT_TYPES.FEED.formats, ['pdf', 'xlsx', 'html']);
  assert.equal(REPORT_TYPES.FEED.population, 'Uploaded source transactions');
  assert.equal(REPORT_TYPES.BUSINESS.population, 'Application transactions');
});

test('scope labels never present a team report as organization-wide', () => {
  assert.equal(businessScopeLabel('ORGANIZATION'), 'Organization');
  assert.equal(businessScopeLabel('TEAM', 'Riyadh team'), 'Team · Riyadh team');
  assert.equal(businessScopeLabel('TEAM'), 'Team');
  assert.equal(feedScopeLabel('SOURCE'), 'Whole source');
  assert.equal(feedScopeLabel('TEAM_EXCEPTIONS'), 'Team exceptions');
  assert.equal(feedScopeLabel('SUPERVISOR_REVIEW_QUEUE'), 'Your team review queue');
});

test('inclusive calendar days become exact UTC boundaries and back without drift', () => {
  assert.deepEqual(inclusiveDaysToUtcRange('', ''), { ok: true, range: null });
  assert.deepEqual(inclusiveDaysToUtcRange('2026-11-01', '2026-11-30').range, { period_start: '2026-11-01T00:00:00.000Z', period_end: '2026-12-01T00:00:00.000Z' });
  assert.deepEqual(inclusiveDaysToUtcRange('2026-11-05', '2026-11-05').range, { period_start: '2026-11-05T00:00:00.000Z', period_end: '2026-11-06T00:00:00.000Z' }, 'a single day is allowed');
  assert.equal(inclusiveDaysToUtcRange('2026-11-05', '').ok, false);
  assert.equal(inclusiveDaysToUtcRange('2026-11-05', '2026-11-04').ok, false);
  assert.equal(inclusiveDaysToUtcRange('2026-02-30', '2026-03-01').ok, false);
  assert.deepEqual(utcRangeToInclusiveDays('2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'), { from: '1 Nov 2026', to: '30 Nov 2026' });
  assert.deepEqual(dailyReportRequest('2026-11-29'), { type: 'DAILY', period_start: '2026-11-29T00:00:00.000Z', period_end: '2026-11-30T00:00:00.000Z' });
  assert.throws(() => dailyReportRequest('2026-13-01'), /valid day/);
});

test('daily reports generate for the latest or a chosen UTC day and download Excel only', async () => {
  const calls = [];
  const service = createReportsService({ post: async (path, body) => { calls.push([path, body]); return { id: 'DR-1', status: 'COMPLETED' }; }, get: async (path) => { calls.push([path]); return { enabled: true }; }, getFile: async (path, options) => { calls.push([path, options]); return new Blob(['xlsx']); } }, 'http://api');
  await service.generateLatest();
  await service.generateForDay('2026-11-29');
  await service.getSchedule();
  await service.downloadExcel('DR-1');
  assert.deepEqual(calls.map(([path]) => path), ['/reports/latest', '/reports', '/reports/schedule', '/reports/DR-1/download']);
  assert.equal(calls[1][1].period_start, '2026-11-29T00:00:00.000Z');
  const { DailyReportView } = await vite.ssrLoadModule('/src/pages/Reports.jsx');
  const report = { id: 'DR-1', status: 'COMPLETED', periodStart: '2026-11-29T00:00:00Z', completedAt: '2026-11-29T23:05:00Z', reportVersion: '1.2',
    dailySummary: { totalTransactions: 5, transactionsEvaluated: 5, highRiskTransactions: 1, averageRiskScore: 40, activeAlerts: 1, reviewedAlerts: 0 },
    riskDistribution: [{ key: 'low', label: 'Low Risk', count: 3, percentage: 60 }, { key: 'high', label: 'High Risk', count: 1, percentage: 20 }],
    alertSummary: { total: 1, active: 1, reviewed: 0, high: 1, medium: 0 }, ruleSummary: [], highRiskTransactions: [] };
  const html = text(render(DailyReportView, { report, onDownload: () => {} }));
  assert.match(html, /Download Excel/);
  assert.doesNotMatch(html, /PDF|HTML/, 'no unsupported daily formats');
  assert.match(html, /29 Nov 2026/);
  assert.match(html, /Organization/);
  assert.doesNotMatch(text(render(DailyReportView, { report: { ...report, status: 'FAILED' }, onDownload: () => {} })), /Download Excel/, 'failed summaries cannot be downloaded');
});

test('business preview uses only persisted document fields, keeps currencies separate and labels commentary', async () => {
  const model = businessPreviewModel(document());
  assert.equal(model.scope, 'Team · Riyadh team');
  assert.equal(model.metrics.total, 10);
  assert.equal(model.commentary, 'not-requested');
  assert.equal(businessPreviewModel({ document: {} }), null, 'no metrics means no invented preview');
  assert.equal(businessPreviewModel(document({ narrative: { status: 'GENERATED' } })).commentary, 'included');
  assert.equal(businessPreviewModel(document({ narrative: { status: 'UNAVAILABLE' } })).commentary, 'unavailable');
  const { BusinessReportPreview } = await vite.ssrLoadModule('/src/components/BusinessReports.jsx');
  const html = text(render(BusinessReportPreview, { model }));
  assert.match(html, /Team · Riyadh team/);
  assert.match(html, /1,200\.50 SAR/);
  assert.match(html, /30\.00 USD/);
  assert.match(html, /Currencies are never combined/);
  assert.match(html, /Suggested review/);
  assert.doesNotMatch(html, /AI-assisted commentary/, 'baseline guidance is not labelled as AI');
  const ai = text(render(BusinessReportPreview, { model: businessPreviewModel(document({ findings: [{ id: 'F1', title: 'Risk', text: 'x', analysis: { recommended_review: 'Review the evidence carefully and record outcomes.' }, analysis_source: 'GEMINI' }] })) }));
  assert.match(ai, /AI-assisted commentary/);
  assert.doesNotMatch(`${html} ${ai}`, /Approved|Certified|Finalized|fraud detected/i);
});

test('business report view: generation state, failure, scope, status and export availability', async () => {
  const { BusinessReportsView } = await vite.ssrLoadModule('/src/components/BusinessReports.jsx');
  let release;
  const controller = createBusinessReportController({
    list: async () => ({ items: [{ id: 'r-1', scope: 'TEAM', period_start: '2026-11-29T00:00:00Z', period_end:'2026-11-30T00:00:00Z', created_at: '2026-11-30T08:00:00Z' }], total: 1 }),
    get: async () => document(),
    create: () => new Promise((resolve) => { release = resolve; }),
    download: async () => new Blob(['<p>memo</p>']),
  }, async () => {});
  await controller.loadList(); await flush(); await flush();
  const form = { day: '', dayMode: 'latest', recipient: 'Management', sender: 'System', dataContext: 'UNVERIFIED', useGemini: false };
  const props = () => ({ state: controller.getSnapshot(), controller, form, setForm: () => {} });
  let html = text(render(BusinessReportsView, props()));
  assert.match(html, /29 Nov 2026/);
  assert.match(html, /Team · Riyadh team/);
  assert.match(html, /Ready/);
  assert.match(html, /Draft for human review/);
  assert.doesNotMatch(html, /Draft, not approved|Approved|Certified|Finalized/);
  for (const label of ['Download PDF', 'Download Excel', 'Download HTML']) assert.match(html, new RegExp(label));
  assert.match(html, /Include AI-assisted commentary/);
  assert.doesNotMatch(render(BusinessReportsView, props()), /type="checkbox" role="switch" checked=""/, 'AI commentary is off by default');
  const generation = controller.generate(form);
  html = text(render(BusinessReportsView, props()));
  assert.match(html, /Generating report…/);
  assert.doesNotMatch(html, /step 1|Analyzing transaction activity/i, 'no invented generation stages');
  release({ id: 'r-1' }); await generation; await flush();
  const failing = createBusinessReportController({ list: async () => ({ items: [], total: 0 }), create: async () => { throw new Error('Report storage is not configured.'); } }, async () => {});
  await failing.loadList(); await failing.generate(form);
  const failed = text(render(BusinessReportsView, { state: failing.getSnapshot(), controller: failing, form, setForm: () => {} }));
  assert.match(failed, /could not be generated\. Report storage is not configured\./);
  assert.match(failed, /No reports generated yet/);
  assert.equal(businessReportRequest({ ...form, useGemini: false }).use_gemini, false);
  controller.cancel(); failing.cancel();
});

test('feed summary and report hub never claim uploaded rows appear in main reports', async () => {
  const [hub, feed, business] = await Promise.all(['pages/Reports.jsx', 'pages/FeedSummary.jsx', 'components/BusinessReports.jsx'].map((file) => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')));
  assert.match(feed, /never mixed into connected-data Business Reports/);
  assert.match(feed, /no conversion or combined total/);
  assert.doesNotMatch(`${hub}${business}`, /uploaded (file|rows|transactions)[^.]*(included|appear|automatically)/i);
  // Uploaded-file reports are reached by choosing the uploaded data source, not a link into Feed Review.
  assert.doesNotMatch(hub, /feed-review\?view=summary/);
  const { ReportTypePicker } = await vite.ssrLoadModule('/src/pages/Reports.jsx');
  const local = (role) => reportTypesFor(role).filter((type) => type.key !== 'feed');
  const admin = render(ReportTypePicker, { types: local('ADMIN'), active: 'business', onSelect: () => {} });
  assert.match(admin, /aria-pressed="true"[^>]*>Business report/);
  assert.match(admin, /aria-pressed="false"[^>]*>Daily audit summary/);
  assert.equal(render(ReportTypePicker, { types: local('SUPERVISOR'), active: 'business', onSelect: () => {} }), '', 'one report type needs no picker');
});

test('statuses use backend terminology and file saves always release object URLs', () => {
  assert.equal(reportStatusLabel('COMPLETED'), 'Ready');
  assert.equal(reportStatusLabel('FAILED'), 'Failed');
  assert.equal(reportStatusLabel('PENDING'), 'Generating');
  const revoked = [];
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ click() { throw new Error('blocked'); } }) };
  try {
    assert.throws(() => saveBlob(new Blob(['x']), 'a.pdf', { createUrl: () => 'blob:1', revokeUrl: (url) => revoked.push(url), schedule: (fn) => fn() }));
  } finally { globalThis.document = previous; }
  assert.deepEqual(revoked, ['blob:1'], 'object URL released even when the click fails');
});

test('Dashboard links to Reports only for report-authorized roles and imports hand off to the source summary', async () => {
  const dashboard = await readFile(new URL('../src/pages/Dashboard.jsx', import.meta.url), 'utf8');
  // The Audit outcomes card (and its Reports link) was removed from the Dashboard.
  assert.doesNotMatch(dashboard, /Audit outcomes|reports\?type=business/);
  const { ImportProgress } = await vite.ssrLoadModule('/src/components/feed/FeedResults.jsx');
  const done = { total: 3, inserted: 3, duplicates: 0, completed: 3, pending: 0, blocked: 0, rejected: 0 };
  assert.match(render(ImportProgress, { source: 'company a', progress: done, canSummarize: true }), /href="\/feed-review\?source_id=company%20a&amp;view=summary"[^>]*>Open Analysis Summary/);
  assert.doesNotMatch(render(ImportProgress, { source: 'company a', progress: done, canSummarize: false }), /Open Analysis Summary/);
  assert.doesNotMatch(render(ImportProgress, { source: 'company a', progress: { ...done, pending: 2 }, canSummarize: true }), /Open Analysis Summary/, 'only after processing finishes');
});
