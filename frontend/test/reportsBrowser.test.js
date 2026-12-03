import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromePath, launchFixtureBrowser } from './fixtures/cdpBrowser.js';

const SCREENSHOTS = process.env.PHASE7_SCREENSHOT;

test('local browser: reports by role, generation, failures, exports, history, feed summary and responsive layout', { skip: !existsSync(chromePath), timeout: 180000 }, async () => {
  const session = await launchFixtureBrowser({
    name: 'phase7-reports', adapter: fileURLToPath(new URL('./fixtures/notificationsApi.js', import.meta.url)),
    entry: '/test/fixtures/reportsBrowser.jsx', routes: ['/reports', '/feed-review'],
  });
  const { origin, cdp, evaluate, waitFor, settle, browserErrors, pause } = session;
  const text = () => evaluate('document.body.innerText');
  const clickText = (label) => evaluate(`(() => { const el = [...document.querySelectorAll('button,a')].find(node => node.textContent.trim() === ${JSON.stringify(label)}); if (!el || el.disabled) throw new Error('Unavailable: ' + ${JSON.stringify(label)}); el.click(); })()`);
  const calls = (method, path) => evaluate(`window.fixture.calls.filter(c => c.method === ${JSON.stringify(method)} && c.path === ${JSON.stringify(path)}).length`);
  const responsive = async (stage) => {
    for (const width of [1920, 1440, 1024, 768, 430, 390]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 768 ? 844 : 1000, deviceScaleFactor: 1, mobile: width < 768 });
      await settle(); await pause(260);
      assert.ok(await evaluate(`document.documentElement.scrollWidth <= ${width}`), `${stage}: overflow at ${width}`);
      if (width < 768) {
        const short = await evaluate("[...document.querySelectorAll('main button, main a.btn, main .report-type')].filter(el => el.checkVisibility() && el.getBoundingClientRect().height < 44).map(el => el.textContent.trim().slice(0, 40))");
        assert.deepEqual(short, [], `${stage}: touch targets at ${width}`);
      }
      if (SCREENSHOTS) await writeFile(`${SCREENSHOTS}-${stage}-${width}.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })).data, 'base64'));
    }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  };
  try {
    // Admin: all three report types; Business report opens the latest saved report.
    await cdp('Page.navigate', { url: `${origin}/reports` });
    await waitFor("document.querySelector('.report-document')");
    // Report type → date → generate, then a compact preview; the full document is one click away.
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.report-type-option')].map(n => n.textContent)"), ['Business report', 'Daily audit summary']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.report-summary-metrics dt')].map(n => n.textContent)"), ['Transactions', 'Evaluated', 'High risk', 'With rule exceptions']);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.report-summary-charts h3')].map(n => n.textContent)"), ['Risk composition', 'Control failures']);
    assert.equal(await evaluate("document.querySelector('.report-full').open"), false, 'the long document is not shown by default');
    assert.equal(await evaluate("document.querySelector('.report-document').checkVisibility()"), false);
    await evaluate("document.querySelector('.report-full').open = true");
    const page = await text();
    assert.match(page, /29 Nov 2026/);
    assert.match(page, /Organization/);
    assert.match(page, /Ready/);
    assert.match(page, /Draft for human review/);
    assert.doesNotMatch(page, /Approved|Certified|Finalized|Draft, not approved/);
    assert.match(page, /481,250\.50 SAR[\s\S]*12,400\.00 USD/);
    assert.equal(await evaluate("document.querySelector('[role=switch]').checked"), false, 'AI commentary is opt-in');
    await responsive('business');

    // Exports: each format is explicit; a failed PDF keeps the report and the other exports.
    await evaluate("window.fixture.fail.add('file:pdf')");
    await clickText('Download PDF');
    await waitFor("document.body.innerText.includes('PDF download failed')");
    assert.match(await text(), /29 Nov 2026/);
    await evaluate("window.fixture.fail.delete('file:pdf')");
    await evaluate("window.fixture.hold.add('file:xlsx')");
    await clickText('Download Excel');
    await waitFor("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Downloading Excel…' && b.disabled)");
    await evaluate("window.fixture.hold.clear(); window.fixture.release()");
    await waitFor("window.fixture.downloads.some(name => name.endsWith('.xlsx'))");
    await clickText('Download PDF');
    await waitFor("window.fixture.downloads.some(name => name.endsWith('.pdf'))");
    const htmlCallsBefore = await evaluate("window.fixture.calls.filter(c => c.method === 'FILE' && c.query?.format === 'html').length");
    await clickText('Download HTML');
    await waitFor("window.fixture.downloads.some(name => name.endsWith('.html'))");
    assert.equal(await evaluate("window.fixture.calls.filter(c => c.method === 'FILE' && c.query?.format === 'html').length"), htmlCallsBefore, 'HTML export reuses the loaded memo');

    // Reopen a saved report from history.
    await evaluate("[...document.querySelectorAll('.report-library-item')][1].click()");
    await waitFor("document.querySelector('#report-view-heading')?.textContent.includes('28 Nov 2026')");
    await waitFor("document.querySelector('.report-document')");

    // Generation: restrained pending state, then the new report; failure is explicit.
    await evaluate("(() => { for (const name of ['fromDate','toDate']) { const input=document.querySelector(`[name=${name}]`); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2026-11-29'); input.dispatchEvent(new Event('input',{bubbles:true})); } })()");
    await evaluate("window.fixture.hold.add('post:/reports/business')");
    await clickText('Generate Report');
    await waitFor("document.body.innerText.includes('Generating report…')");
    await evaluate("window.fixture.hold.clear(); window.fixture.release()");
    await waitFor("!document.body.innerText.includes('Generating report…') && document.querySelector('#report-view-heading')?.textContent.includes('29 Nov 2026')");
    assert.equal(await evaluate('window.fixture.created'), 1);
    assert.equal(await evaluate("window.fixture.calls.find(c => c.method === 'POST' && c.path === '/reports/business').body.use_gemini"), false);
    await evaluate("window.fixture.fail.add('post:/reports/business')");
    await waitFor("document.querySelector('.report-generator-form input[type=date]')");
    await evaluate("(() => { for (const input of document.querySelectorAll('.report-generator-form input[type=date]')) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2026-11-20'); input.dispatchEvent(new Event('input', { bubbles: true })); } })()");
    await clickText('Generate Report');
    await waitFor("document.body.innerText.includes('could not be generated')");
    const failedPost = await evaluate("window.fixture.calls.filter(c => c.method === 'POST' && c.path === '/reports/business').at(-1).body");
    assert.equal(failedPost.period_start, '2026-11-19T21:00:00.000Z');
    assert.equal(failedPost.period_end, '2026-11-20T21:00:00.000Z');
    assert.match(await text(), /29 Nov 2026/, 'a failed generation keeps the open report');
    await evaluate("window.fixture.fail.clear()");

    // Daily audit summary: Admin only, Excel only.
    await evaluate("[...document.querySelectorAll('.report-type-option')].find(el => el.textContent === 'Daily audit summary').click()");
    await waitFor("document.querySelector('#daily-report-heading')");
    const daily = await evaluate("document.querySelector('.daily-reports').innerText");
    assert.match(daily, /Download Excel/);
    assert.doesNotMatch(daily, /Download PDF|Download HTML/);
    assert.match(daily, /Automatic daily generation is on/);
    await clickText('Download Excel');
    await waitFor("window.fixture.downloads.filter(name => name.endsWith('.xlsx')).length >= 2");
    await evaluate("document.querySelectorAll('.daily-reports .report-radio input')[1].click()");
    await waitFor("document.querySelector('.daily-reports input[type=date]')");
    await evaluate("(() => { const input = document.querySelector('.daily-reports input[type=date]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2026-11-15'); input.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await clickText('Generate summary');
    await waitFor("window.fixture.calls.some(c => c.method === 'POST' && c.path === '/reports')");
    assert.equal(await evaluate("window.fixture.calls.find(c => c.method === 'POST' && c.path === '/reports').body.period_start"), '2026-11-15T00:00:00.000Z');
    assert.equal(new URL(await evaluate('location.href')).searchParams.get('type'), 'daily');
    await responsive('daily');

    // Uploaded-file Analysis Summary: source-scoped, compact preview first, readable dates, separate currencies.
    // (In the app it is shown on Reports when an uploaded file is the active data source.)
    await cdp('Page.navigate', { url: `${origin}/feed-review?view=summary` });
    await waitFor("document.querySelector('[data-summary-count=transactions]')");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.feed-summary .report-summary-metrics dt')].map(n => n.textContent)"), ['Transactions', 'Processed', 'Flagged by rules', 'Needs review']);
    await evaluate("document.querySelector('.feed-summary .view-help summary').click()");
    await evaluate("document.querySelector('.feed-summary .report-full').open = true");
    const feed = await evaluate("document.querySelector('.feed-summary').innerText");
    assert.match(feed, /never mixed into connected-data Business Reports/);
    assert.match(feed, /Whole source/);
    assert.match(feed, /21,480,390\.25 SAR[\s\S]*145,200\.00 USD/);
    assert.doesNotMatch(feed, /21,625,590/, 'currencies are never added together');
    assert.match(feed, /Showing the largest 100 of 132/);
    assert.match(feed, /Schedule truncated/);
    assert.equal(await evaluate("document.querySelectorAll('.feed-summary table[aria-label=\"Summary departments\"] tbody tr').length"), 10);
    await waitFor("document.querySelectorAll('.feed-summary-filters input[type=date]').length === 2");
    await evaluate("(() => { const [from, to] = document.querySelectorAll('.feed-summary-filters input[type=date]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(from, '2026-11-01'); from.dispatchEvent(new Event('input', { bubbles: true })); set.call(to, '2026-11-30'); to.dispatchEvent(new Event('input', { bubbles: true })); })()");
    await clickText('Generate Report');
    await waitFor("window.fixture.calls.some(c => c.path === '/feed-review/summary' && c.query?.period_end === '2026-11-30T21:00:00.000Z')");
    await waitFor("document.querySelector('.feed-summary-meta')?.innerText.includes('1 Nov 2026 – 30 Nov 2026')");
    await clickText('Download PDF');
    await waitFor("window.fixture.downloads.some(name => name === 'Feed-Summary-company-riyadh.pdf')");
    assert.equal(await evaluate("window.fixture.calls.filter(c => c.path === '/feed-review/summary/download').at(-1).query.period_start"), '2026-10-31T21:00:00.000Z');
    await evaluate("window.fixture.fail.add('file:html')");
    await clickText('Download HTML');
    await waitFor("document.body.innerText.includes('HTML download failed')");
    assert.ok(await evaluate("!!document.querySelector('[data-summary-count=transactions]')"), 'failed export keeps the summary');
    await evaluate("window.fixture.fail.clear()");
    await responsive('feed-summary');

    // Supervisor: team-scoped business report, no daily summaries.
    await cdp('Page.navigate', { url: `${origin}/reports?role=SUPERVISOR&type=daily` });
    await waitFor("document.querySelector('.report-document')");
    assert.equal(await evaluate("document.querySelectorAll('.report-type-option').length"), 0, 'one report type needs no picker');
    assert.match(await text(), /Team · Riyadh audit team/);
    assert.equal(await calls('GET', '/reports'), 0, 'Supervisor never requests Admin daily summaries');

    // Auditor: the Reports route stays denied and no report endpoints are called.
    await cdp('Page.navigate', { url: `${origin}/reports?role=AUDITOR` });
    await waitFor("document.body.innerText.includes('Access Denied') || document.body.innerText.includes('No reports are available')");
    await pause(300);
    assert.equal(await evaluate("window.fixture.calls.filter(c => c.path.startsWith('/reports')).length"), 0);
    assert.doesNotMatch(await text(), /Generate report|Download PDF/);
    assert.deepEqual(browserErrors, []);
  } finally {
    await session.close();
  }
});
