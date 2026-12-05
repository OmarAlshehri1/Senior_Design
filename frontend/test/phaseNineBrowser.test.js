// EXPO Phase 9 end-to-end UI flows against a local mock API (no production).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromePath, launchFixtureBrowser } from './fixtures/cdpBrowser.js';

const SCREENSHOTS = process.env.PHASE9_SCREENSHOT;
const WIDTHS = [1920, 1440, 1024, 768, 430, 390];

test('local browser: risk warning, audit scope, uploaded workspace, AI lifecycle and live input across viewports', { skip: !existsSync(chromePath), timeout: 240000 }, async () => {
  const session = await launchFixtureBrowser({
    name: 'phase9', adapter: fileURLToPath(new URL('./fixtures/notificationsApi.js', import.meta.url)), entry: '/test/fixtures/phaseNineBrowser.jsx',
    routes: ['/', '/alerts', '/team-activity', '/transactions', '/reports', '/ai-model', '/vendors', '/profile'],
  });
  const { origin, cdp, evaluate, waitFor, settle, navigate, browserErrors, pause } = session;
  const text = () => evaluate('document.body.innerText');
  const calls = (filter) => evaluate(`window.fixture.calls.filter(c => ${filter}).length`);
  const clickText = (label, scope = 'document') => evaluate(`(() => { const el = [...${scope}.querySelectorAll('button,a,summary')].find(n => n.textContent.trim() === ${JSON.stringify(label)} || n.getAttribute('aria-label') === ${JSON.stringify(label)}); if (!el || el.disabled) throw new Error('Unavailable: ' + ${JSON.stringify(label)}); el.click(); })()`);
  const setValue = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); })()`);
  // Identity switches happen on the Dashboard (every role may open it), then navigate.
  const as = async (who, path) => {
    await navigate('/'); await settle();
    await evaluate(`window.fixture.change(${JSON.stringify(who)})`);
    await waitFor(`document.querySelector('.topbar-identity')?.textContent.includes(${JSON.stringify({ admin: 'Local Admin', sup: 'Sara Supervisor', ali: 'Ali Auditor' }[who])})`);
    await navigate(path); await settle();
  };
  const viewports = async (stage, check = async () => {}) => {
    for (const width of WIDTHS) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(240);
      const layout = await evaluate("({ scroll: document.documentElement.scrollWidth, inner: innerWidth, topbar: (() => { const t = document.querySelector('.topbar'); return t ? t.scrollWidth > t.clientWidth + 1 : false; })() })");
      assert.ok(layout.scroll <= layout.inner, `${stage}: horizontal overflow at ${width} (${layout.scroll} > ${layout.inner})`);
      assert.equal(layout.topbar, false, `${stage}: topbar overflow at ${width}`);
      await check(width);
      if (SCREENSHOTS) {
        const capture = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        await writeFile(`${SCREENSHOTS}-${stage}-${width}.png`, Buffer.from(capture.data, 'base64'));
      }
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await settle();
  };
  try {
    await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp('Page.navigate', { url: `${origin}/` });
    await waitFor("document.querySelector('.kpi-card') && document.body.innerText.includes('47,532')");
    assert.equal(await evaluate("document.querySelectorAll('.risk-warning').length"), 0, 'no warning without a confirmed notification');

    // FLOW A: a confirmed HIGH risk-alert notification → prominent warning → Review opens the authorized alert.
    await evaluate("window.fixture.alerts.unshift({ id: 'AL-901', transaction_id: 'TX-0002', severity: 'HIGH', title: 'Approval limit exceeded', risk_score: 92, status: 'ACTIVE', created_at: new Date().toISOString(), rule_keys: ['approval_limits'], assignment: null }); window.fixture.add('admin', { id: 'n-high', type: 'HIGH_RISK_ALERT', priority: 'HIGH', title: 'High-risk alert created', message: 'Transaction TX-0002 requires priority review.', resourceType: 'ALERT', resourceId: 'AL-901' }); window.fixture.emit()");
    await waitFor("document.querySelector('.risk-warning-high')");
    const box = await evaluate("(() => { const r = document.querySelector('.risk-warning').getBoundingClientRect(); return { top: r.top, height: r.height }; })()");
    assert.ok(box.top < 220, `warning sits near the top (${box.top})`);
    assert.match(await evaluate("document.querySelector('.risk-warning').innerText"), /HIGH RISK[\s\S]*High-risk alert created[\s\S]*TX-0002 requires priority review/i);
    assert.equal(await evaluate("document.querySelectorAll('.toast-live').length"), 0, 'announced once, by the warning');
    await viewports('warning-high', async (width) => {
      const actions = await evaluate("[...document.querySelectorAll('.risk-warning button')].map(b => ({ text: b.textContent.trim(), h: b.getBoundingClientRect().height, visible: b.checkVisibility() }))");
      assert.deepEqual(actions.map((a) => a.text), ['Review', 'Dismiss']);
      if (width < 768) assert.ok(actions.every((a) => a.h >= 44), `warning touch targets at ${width}`);
    });
    await clickText('Review');
    await waitFor("location.pathname === '/alerts' && location.search.includes('alert=AL-901')");
    await waitFor("!document.querySelector('.risk-warning')");
    assert.equal(await calls("c.method === 'PATCH' && c.path === '/notifications/n-high/read'"), 1, 'Review opens the notification (marks it read)');
    assert.equal(await calls("c.method === 'POST' && c.path.startsWith('/alerts')"), 0, 'Review never reviews or resolves the alert');

    // MEDIUM: clear but calmer; Dismiss is visual only.
    await evaluate("window.fixture.add('admin', { id: 'n-medium', type: 'MEDIUM_RISK_ALERT', priority: 'NORMAL', title: 'Medium-risk alert created', message: 'Transaction TX-0003 should be reviewed.', resourceType: 'ALERT', resourceId: 'AL-900' }); window.fixture.emit()");
    await waitFor("document.querySelector('.risk-warning-medium')");
    assert.equal(await evaluate("document.querySelector('.risk-warning [role=status]')?.getAttribute('aria-live')"), 'polite');
    const colors = await evaluate("getComputedStyle(document.querySelector('.risk-warning')).backgroundColor");
    assert.notEqual(colors, 'rgb(183, 50, 50)', 'MEDIUM is visibly less severe than HIGH');
    await viewports('warning-medium');
    await clickText('Dismiss warning (the alert stays open)');
    await waitFor("!document.querySelector('.risk-warning')");
    assert.equal(await calls("c.method === 'PATCH' && c.path === '/notifications/n-medium/read'"), 0, 'Dismiss does not mark anything read');
    assert.equal(await calls("c.method !== 'GET' && c.path.startsWith('/alerts')"), 0);

    // FLOW B: Supervisor assigns vendor, category and transaction scope; Auditor sees the union; revoke removes it.
    await as('sup', '/team-activity');
    await waitFor("document.querySelector('#team-scope-heading')");
    // The auditor list loads after the heading; wait for the option before choosing it.
    await waitFor("[...(document.querySelector('.team-scope-area select')?.options ?? [])].some(o => o.value === 'ali')");
    await evaluate("(() => { const select = [...document.querySelectorAll('.team-scope-area select')][0]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'ali'); select.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await waitFor("document.querySelector('.audit-scope-add') && document.querySelectorAll('.audit-scope-result-list li').length === 20");
    assert.match(await evaluate("document.querySelector('.audit-scope-truncated').textContent"), /Refine the search/, 'large vendor lists are searched, not dumped');
    await setValue('.audit-scope-search input', 'Vendor A');
    await waitFor("document.querySelectorAll('.audit-scope-result-list li').length === 1");
    await clickText('Assign vendor Vendor A to Ali Auditor');
    await waitFor("[...document.querySelectorAll('.audit-scope-chip strong')].some(n => n.textContent === 'Vendor A')");
    await evaluate("document.querySelector('.audit-scope-type input[value=CATEGORY]').click()");
    await setValue('.audit-scope-search input', 'trav');
    await waitFor("document.querySelectorAll('.audit-scope-result-list li').length === 1");
    await clickText('Assign category Travel to Ali Auditor');
    await waitFor("[...document.querySelectorAll('.audit-scope-chip strong')].some(n => n.textContent === 'Travel')");
    await evaluate("document.querySelector('.audit-scope-type input[value=TRANSACTION]').click()");
    await setValue('.audit-scope-search input', 'TX-0003');
    await waitFor("document.querySelectorAll('.audit-scope-result-list li').length === 1");
    await clickText('Assign transaction TX-0003 to Ali Auditor');
    await waitFor("document.querySelectorAll('.audit-scope-chip').length === 3");
    assert.deepEqual(await evaluate("window.fixture.calls.filter(c => c.method === 'POST' && c.path === '/audit-scope/auditors/ali').map(c => c.body)"),
      [{ scope_type: 'VENDOR', target: '101' }, { scope_type: 'CATEGORY', target: 'Travel' }, { scope_type: 'TRANSACTION', target: 'TX-0003' }]);
    assert.match(await evaluate("document.querySelector('.audit-scope').innerText"), /Vendor A[\s\S]*ID V-A/, 'readable labels, raw IDs secondary');
    await viewports('scope-assignment', () => evaluate("document.querySelector('.audit-scope').scrollIntoView({ block: 'start' })"));

    await as('ali', '/transactions');
    await waitFor("document.body.innerText.includes('TX-0012')");
    const union = await evaluate("[...new Set(document.body.innerText.match(/TX-\\d{4}/g))].sort()");
    assert.deepEqual(union, ['TX-0001', 'TX-0002', 'TX-0003', 'TX-0005', 'TX-0006', 'TX-0009', 'TX-0010', 'TX-0012'], 'Vendor A rows + Travel rows + direct + alert grant');
    await navigate('/profile');
    await waitFor("document.querySelectorAll('.audit-scope-chip').length === 3");
    assert.equal(await evaluate("!!document.querySelector('.audit-scope-add') || !!document.querySelector('.audit-scope-chip-remove')"), false, 'Auditor reads own scope without management controls');

    await as('sup', '/team-activity');
    await waitFor("document.querySelector('.team-scope-area select')");
    await evaluate("(() => { const select = document.querySelector('.team-scope-area select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'ali'); select.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await waitFor("document.querySelectorAll('.audit-scope-chip').length === 3");
    await clickText('Revoke vendor Vendor A');
    await clickText('Revoke');
    await waitFor("document.querySelectorAll('.audit-scope-chip').length === 2");
    await as('ali', '/transactions');
    await waitFor("document.body.innerText.includes('TX-0012') && !document.body.innerText.includes('TX-0001')");
    assert.deepEqual(await evaluate("[...new Set(document.body.innerText.match(/TX-\\d{4}/g))].sort()"), ['TX-0002', 'TX-0003', 'TX-0006', 'TX-0010', 'TX-0012']);

    // FLOW C: Settings → Data Source → Uploaded File; the same pages follow the source; then back to Connected.
    await as('admin', '/');
    assert.equal(await evaluate("!!document.querySelector('.workspace-bar')"), false, 'no global workspace selector');
    const connectedSummaryCalls = await calls("c.path === '/dashboard/summary'");
    await navigate('/settings');
    await waitFor("[...document.querySelectorAll('#data-source button')].some(b => b.textContent.trim() === 'Use uploaded data')");
    assert.match(await evaluate("document.querySelector('#data-source').innerText"), /Connected System[\s\S]*Active[\s\S]*Uploaded File[\s\S]*acme-upload-2026/);
    await clickText('Use uploaded data');
    await waitFor("document.querySelector('.data-source-message')?.textContent.includes('acme-upload-2026')");
    await viewports('settings-data-source');
    await navigate('/');
    await waitFor("document.querySelector('.source-indicator') && document.body.innerText.includes('1,240')");
    assert.doesNotMatch(await evaluate("document.querySelector('main').innerText"), /47,532/, 'connected numbers never appear for the uploaded source');
    assert.equal(await calls("c.path === '/dashboard/summary'"), connectedSummaryCalls, 'uploaded dashboard reads Feed endpoints only');
    // Same Dashboard design as connected data: KPI cards, combined Risk distribution,
    // the role-aware progress card, needs attention and recent transactions.
    await waitFor("document.querySelector('.area-dist .risk-donut')");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.kpi-card dt')].map(n => n.textContent)"), ['Transactions', 'Processed', 'High risk', 'Needs review']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.dash-card h2')].map(h => h.textContent)"),
      ['Risk distribution', 'Audit progress', 'Needs attention', 'Recent transactions']);
    // Values are the uploaded file's own saved results (one HIGH, one LOW, one unscored record).
    assert.match(await evaluate("document.querySelector('.area-dist').innerText"), /High risk\s*1[\s\S]*Low risk\s*1[\s\S]*Average risk score\s*47/);
    assert.match(await evaluate("document.querySelector('.area-attention').innerText"), /127[\s\S]*ACME-1000/);
    assert.equal(await evaluate("!!document.querySelector('.area-recent .transactions-table')"), true);
    assert.equal(await evaluate("[...document.querySelectorAll('.sidebar-link')].some(l => l.textContent.trim() === 'Needs Review')"), true);
    assert.equal(await evaluate("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Return to Connected Data')"), false);
    await viewports('uploaded-dashboard');
    // Large cohorts keep their real first-page recent rows without presenting
    // the partial page's risk distribution as a full-population aggregate.
    await evaluate("window.fixture.uploadedTotal=9477;window.fixture.uploadedSummary={counts:{transactions:9477,completed:9477,pending:0,blocked:0,other_unprocessed:0,combined_risk_scored:0,combined_risk_unscored:9477,failed_transactions:0,open_exceptions:0,in_review:0,closed_exceptions:0},rules:[],currencies:[],departments:[]}");
    await navigate('/settings');
    await waitFor("document.querySelector('#data-source')");
    const largeStart = await evaluate('window.fixture.calls.length');
    await navigate('/');
    await waitFor("document.querySelector('.area-recent .transactions-table') && document.body.innerText.includes('9,477')");
    assert.equal(await evaluate("!!document.querySelector('.area-dist .risk-donut')"), false);
    assert.match(await evaluate("document.querySelector('.area-recent').innerText"), /ACME-1000/);
    assert.doesNotMatch(await evaluate("document.querySelector('.area-recent').innerText"), /No transactions/);
    assert.equal(await evaluate(`window.fixture.calls.slice(${largeStart}).filter(c=>c.path==='/feed-review/transactions'&&String(c.query?.page_size)!=='1').length`), 1, 'a large Dashboard needs only its first recent page');
    assert.equal(await evaluate(`window.fixture.calls.slice(${largeStart}).filter(c=>c.path==='/feed-review/transactions'&&String(c.query?.page_size)==='1').length`), 1, 'one single-row probe finds the latest import day');
    await evaluate('delete window.fixture.uploadedTotal');
    // A fully processed, zero-exception upload with one category shows no empty category card.
    await evaluate("window.fixture.uploadedSummary = {counts:{transactions:1240,completed:1240,pending:0,blocked:0,other_unprocessed:0,combined_risk_scored:1240,combined_risk_unscored:0,failed_transactions:0,open_exceptions:0,in_review:0,closed_exceptions:0},rules:[],departments:[{category:null,transactions:1240,failed_transactions:0}],currencies:[]}");
    await clickText('Refresh dashboard');
    await waitFor("[...document.querySelectorAll('.kpi-card')].some(card => card.innerText.includes('Needs review') && /\\b0\\b/.test(card.innerText))");
    assert.equal(await calls("c.path === '/dashboard/summary'"), connectedSummaryCalls);
    await viewports('uploaded-dashboard-quiet');
    await evaluate('window.fixture.uploadedSummary = null');
    await clickText('Refresh dashboard');
    await waitFor("[...document.querySelectorAll('.kpi-card')].some(card => card.innerText.includes('127'))");

    await evaluate('scrollTo(0, 0)');
    await navigate('/transactions');
    await waitFor("document.querySelector('h1')?.textContent === 'Transactions' && document.querySelector('.transactions-page .transactions-table')?.innerText.includes('ACME-1000')");
    // The same Transactions table, columns and pagination as connected data.
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.transactions-table th')].map(th => th.textContent.trim())"), ['Transaction', 'Vendor', 'Amount', 'Rule status', 'Risk', 'Time', 'Open']);
    assert.deepEqual(await evaluate("[!!document.querySelector('.pagination-bar'), !!document.querySelector('.source-indicator')]"), [true, true]);
    assert.equal(await evaluate("!!document.querySelector('.feed-review-toolbar')"), false, 'source is fixed by Settings');
    await evaluate("document.querySelector('.transactions-table tbody tr').click()");
    await waitFor("document.querySelector('.feed-review-detail')?.innerText.includes('Accounting Rules Evaluation')");
    await viewports('uploaded-transactions');
    await navigate('/alerts');
    await waitFor("document.querySelector('h1')?.textContent === 'Needs Review' && document.querySelector('.alerts-table')");
    assert.match(await evaluate("document.querySelector('.alerts-table').innerText"), /Severity[\s\S]*Transaction[\s\S]*Reason[\s\S]*ACME-1000/);
    await viewports('uploaded-needs-review');
    await navigate('/reports');
    await waitFor("document.querySelector('#feed-summary-heading') && document.querySelector('[data-summary-count=transactions]')");
    assert.equal(await evaluate("!!document.querySelector('.feed-summary .report-summary-metrics')"), true);
    await clickText('Download PDF');
    await waitFor("window.fixture.calls.some(c => c.method === 'FILE' && c.path === '/feed-review/summary/download' && c.query.format === 'pdf')");
    await viewports('uploaded-reports');
    await navigate('/settings');
    await waitFor("[...document.querySelectorAll('#data-source button')].some(b => b.textContent.trim() === 'Use connected data')");
    await clickText('Use connected data');
    await navigate('/');
    await waitFor("document.body.innerText.includes('47,532') && !document.querySelector('.source-indicator')");
    assert.equal(await evaluate("[...document.querySelectorAll('.sidebar-link')].some(l => l.textContent.trim() === 'Alerts')"), true);
    assert.equal(await calls("c.method === 'DELETE' && c.path.includes('feed')"), 0, 'switching never deletes uploaded evidence');

    // FLOW E: AI lifecycle; then Dashboard → live transaction → complete live input with prominent timing.
    await navigate('/ai-model');
    await waitFor("document.querySelector('.model-all-details')");
    assert.equal(await evaluate("document.querySelector('.model-all-details').open"),false);
    await clickText('View technical details');
    await waitFor("document.querySelectorAll('.model-pipeline li').length === 7");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.model-pipeline h3')].map(h => h.textContent)"),
      ['Historical Transactions', 'Feature Preparation', 'Offline Training', 'Validation', 'Testing', 'Approved Model', 'Live Inference']);
    await waitFor("document.querySelector('.model-pipeline li.is-live .model-stage-status').textContent === 'Running now'");
    assert.doesNotMatch(await text(), /Start training|Train now|Retrain/);
    await viewports('ai-model');
    assert.doesNotMatch(await text(), /Run a live transaction/, 'the AI Model page has no live-transaction action');
    await navigate('/');
    await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Run live transaction')");
    await clickText('Run live transaction');
    await waitFor("document.querySelector('[role=dialog] .live-example')");
    await evaluate("document.querySelector('.live-example').click()");
    await waitFor("document.querySelector('.live-readiness.is-complete')");
    await viewports('live-input', async (width) => {
      if (width < 768) assert.deepEqual(await evaluate("[...document.querySelectorAll('[role=dialog] button,[role=dialog] input')].filter(el => el.checkVisibility() && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 44).map(el => el.name || el.textContent)"), [], `live dialog touch targets at ${width}`);
    });
    await clickText('Process transaction');
    await waitFor("document.querySelector('.live-timing')");
    assert.match(await evaluate("document.querySelector('.live-result').innerText"), /API response time[\s\S]*\d+\.\d\d s[\s\S]*Browser-measured/i);
    const posted = await evaluate("window.fixture.calls.find(c => c.method === 'POST' && c.path === '/transactions').body");
    for (const key of ['timestamp', 'vendor_id', 'vendor_name', 'invoice_number', 'category', 'amount', 'currency', 'created_by', 'approved_by', 'approver_role', 'approval_limit']) assert.notEqual(posted[key], null, key);
    await viewports('live-result');
    assert.equal(await calls("c.method === 'UNEXPECTED'"), 0, JSON.stringify(await evaluate("window.fixture.calls.filter(c => c.method === 'UNEXPECTED')")));
    assert.deepEqual(browserErrors, []);
  } finally {
    await session.close();
  }
});
